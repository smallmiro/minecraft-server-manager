/** An external CLI has no cluster DNS, kubeconfig or access to management volumes. */
export class ManagementApi {
  private constructor(private readonly base: string, private readonly key: string, private readonly client: string) {}

  static fromEnv(env = process.env): ManagementApi | undefined {
    switch (env.MCCTL_RUNTIME) {
      case undefined:
      case 'docker-compose':
        return undefined;
      case 'kubernetes':
        break;
      default:
        throw new Error('Invalid MCCTL_RUNTIME. Use docker-compose or kubernetes.');
    }
    return ManagementApi.fromUrl(env.MCCTL_API_URL, env.MCCTL_API_KEY);
  }

  /** `subject` names who needs the settings in error messages. */
  static fromUrl(address?: string, key?: string, client = 'cli', subject = 'Kubernetes'): ManagementApi {
    let url: URL;
    try {
      url = new URL(address ?? '');
    } catch {
      throw new Error(subject + ' requires a valid MCCTL_API_URL.');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
      throw new Error('MCCTL_API_URL must use HTTPS (or loopback HTTP) without credentials, query or fragment.');
    }
    if (!key?.trim() || /[\r\n]/.test(key)) throw new Error(subject + ' requires MCCTL_API_KEY.');
    return new ManagementApi(url.origin + url.pathname.replace(/\/+$/, ''), key, client);
  }

  private async send(path: string, method: string, data?: unknown, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { 'X-API-Key': this.key, 'X-Mcctl-Client': this.client };
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(this.base + '/api' + path, {
        method, headers, body: JSON.stringify(data),
        redirect: 'manual', signal: signal ?? AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error('Management API unavailable. Check connectivity and MCCTL_API_URL.');
    }
    // Neither transport errors nor response bodies are safe to print (a proxy may echo credentials).
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new ManagementApiError(response.status);
    }
    return response;
  }

  async followLogs(path: string, onLine: (log: string) => void): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await this.send(path, 'GET', undefined, controller.signal);
      clearTimeout(timer);
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('Expected a log stream from the management API.');
      }
      // The API sends one JSON data line per event. Read directly so aborting
      // at connection-closed cannot emit an error on a detached readline stream.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let partial = '';
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) return;
        const lines = (partial + decoder.decode(value, { stream: true })).split('\n');
        partial = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const event = JSON.parse(line.slice(5));
          if (event.type === 'connection-closed') return;
          if (event.type === 'server-log' && typeof event.data?.log === 'string') onLine(event.data.log);
        }
      }
    } catch (error) {
      if (error instanceof ManagementApiError) throw error;
      throw new Error('Management API log stream unavailable.');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  /** Some writes return 204, others 200 with a confirmation the caller does not need. */
  async write(path: string, method: string, data?: unknown): Promise<void> {
    const response = await this.send(path, method, data);
    await response.body?.cancel().catch(() => {});
  }

  async request<T>(path: string, method = 'GET', data?: unknown, timeoutMs = 30_000): Promise<T> {
    const response = await this.send(path, method, data, AbortSignal.timeout(timeoutMs));
    try {
      return await response.json() as T;
    } catch {
      throw new Error('Invalid management API response.');
    }
  }
}

export class ManagementApiError extends Error {
  constructor(readonly status: number) {
    const reason = status === 501 ? 'operation not supported by the selected runtime'
      : status === 401 ? 'authentication failed'
      : status === 403 ? 'permission denied'
      : status >= 500 ? 'unavailable'
      : 'request rejected';
    super('Management API ' + reason + ' (HTTP ' + status + ').');
  }
}

/** URLs normalize dot segments even when encoded. Never let a CLI argument change the target route. */
export function apiSegment(value: string): string {
  if (!value || value === '.' || value === '..') throw new Error('Invalid management API resource name.');
  return encodeURIComponent(value);
}
