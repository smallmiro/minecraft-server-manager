import { request as httpsRequest, type RequestOptions } from 'node:https';
import { readFile } from 'node:fs/promises';
import { RuntimeQueryTimeoutError, RuntimeUnavailableError } from '../../../application/ports/outbound/IContainerRuntimePort.js';

const groups = {
  pods: 'api/v1',
  services: 'api/v1',
  secrets: 'api/v1',
  configmaps: 'api/v1',
  persistentvolumeclaims: 'api/v1',
  statefulsets: 'apis/apps/v1',
  jobs: 'apis/batch/v1',
};

export type KubernetesResource = keyof typeof groups;
export interface KubernetesRequest {
  name?: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface KubernetesClient {
  readonly namespace: string;
  request<T>(resource: KubernetesResource, options?: KubernetesRequest): Promise<T>;
  logs(pod: string, query: Record<string, string>, onChunk: (data: string) => void, signal?: AbortSignal): Promise<void>;
}

export class KubernetesApiError extends RuntimeUnavailableError {
  constructor(readonly status: number) {
    super(`Kubernetes API returned HTTP ${status}`);
    this.name = 'KubernetesApiError';
  }
}

export function checkNamespace(namespace: string): void {
  if (typeof namespace !== 'string' || !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace)) {
    throw new Error('A valid Kubernetes server namespace is required');
  }
}

const serviceAccount = '/var/run/secrets/kubernetes.io/serviceaccount';

async function credentials() {
  const [ca, token] = await Promise.all([
    readFile(`${serviceAccount}/ca.crt`),
    readFile(`${serviceAccount}/token`, 'utf8'),
  ]);
  return { ca, token: token.trim() };
}

/** Re-read projected credentials on every request. Only namespaced endpoints are exposed. */
export class InClusterKubernetesClient implements KubernetesClient {
  constructor(
    readonly namespace: string,
    private readonly timeoutMs = 10000,
    private readonly loadCredentials = credentials,
    private readonly requestHttps: (options: RequestOptions) => ReturnType<typeof httpsRequest> = httpsRequest,
  ) {
    checkNamespace(namespace);
  }

  async request<T>(resource: KubernetesResource, options: KubernetesRequest = {}): Promise<T> {
    const text = await this.send(resource, options);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new RuntimeUnavailableError('Invalid Kubernetes API response');
    }
  }

  async logs(pod: string, query: Record<string, string>, onChunk: (data: string) => void, signal?: AbortSignal) {
    await this.send('pods', { name: pod, query, signal }, onChunk);
  }

  private async send(resource: KubernetesResource, options: KubernetesRequest, onChunk?: (data: string) => void) {
    const { name, method = 'GET', signal, query, body } = options;
    if (!Object.hasOwn(groups, resource)) throw new Error('Invalid Kubernetes resource');
    if (name !== undefined && !/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(name)) {
      throw new Error('Invalid Kubernetes resource name');
    }
    const base = `/${groups[resource]}/namespaces/${this.namespace}/${resource}`;
    const path = base + (name ? '/' + name : '') + (onChunk ? '/log' : '') +
      (query ? '?' + new URLSearchParams(query) : '');
    signal?.throwIfAborted();
    const { ca, token } = await this.loadCredentials().catch(() => {
      throw new RuntimeUnavailableError('Kubernetes service account unavailable');
    });
    const timeout = new RuntimeQueryTimeoutError('Kubernetes query timed out');
    const unavailable = () => new RuntimeUnavailableError('Kubernetes API unavailable');
    // Node does not infer Content-Length for DELETE. Without framing, Kubernetes
    // can receive an unconditional delete and parse the preconditions as a new request.
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise<string>((resolve, reject) => {
      const req = this.requestHttps({
        hostname: 'kubernetes.default.svc', ca, method, path, signal,
        headers: {
          Authorization: 'Bearer ' + token,
          ...(payload !== undefined && { 'Content-Length': Buffer.byteLength(payload) }),
          'Content-Type': method === 'PATCH' ? 'application/merge-patch+json' : 'application/json',
        },
      });
      const timer = setTimeout(() => req.destroy(timeout), this.timeoutMs);
      req.on('close', () => clearTimeout(timer));
      req.on('error', error => reject(error === timeout ? timeout : unavailable()));
      req.on('response', res => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          reject(new KubernetesApiError(status));
          res.destroy();
          return;
        }
        if (onChunk && query?.follow === 'true') clearTimeout(timer);
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (onChunk) {
            try { onChunk(chunk); } catch { req.destroy(unavailable()); }
          } else {
            text += chunk;
          }
        });
        res.on('end', () => resolve(text));
        res.on('error', () => reject(unavailable()));
      });
      req.end(payload);
    });
  }
}
