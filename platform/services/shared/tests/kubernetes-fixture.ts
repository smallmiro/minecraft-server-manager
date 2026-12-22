import { expect, vi } from 'vitest';
import {
  createSpecDocument, parseCreateServerConfig, KubernetesServerSpecRepository,
  KubernetesApiError, type KubernetesClient, type KubernetesRequest,
} from '../src/index.js';

export function doc(name = 'alpha', worldName = name) {
  const parsed = parseCreateServerConfig({ name, worldName, version: '1.21.4', type: 'VANILLA', memory: '2G' });
  return createSpecDocument(parsed.name, parsed.createOptions, parsed.versionToWrite);
}

function merge(object: any, patch: any) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete object[key];
    else if (typeof value !== 'object' || Array.isArray(value)) object[key] = value;
    else merge(object[key] ??= {}, value);
  }
}

export function cluster(onPodRead?: () => void) {
  const store = new Map<string, any>();
  let revision = 0;
  let fail: string | undefined;
  const request = vi.fn(async (resource: string, options: KubernetesRequest = {}) => {
    const { name, method = 'GET' } = options;
    if (resource === 'pods' && method === 'GET') onPodRead?.();
    const body = options.body as any;
    const key = resource + '/' + (name ?? body?.metadata.name);
    if (fail === method + ' ' + resource) {
      fail = undefined;
      throw new KubernetesApiError(503);
    }
    if (!name && method === 'GET') {
      return { items: structuredClone([...store].filter(([k]) => k.startsWith(resource + '/')).map(([, v]) => v)) };
    }
    const existing = store.get(key);
    if (method === 'POST') {
      if (existing) throw new KubernetesApiError(409);
      expect(body.metadata.namespace).toBe('games');
      store.set(key, structuredClone(body));
      store.get(key).metadata.uid = 'uid-' + ++revision;
    } else {
      if (!existing) throw new KubernetesApiError(404);
      if (method === 'GET') return structuredClone(existing);
      if (method === 'DELETE') {
        expect(body.preconditions).toEqual({ uid: existing.metadata.uid, resourceVersion: existing.metadata.resourceVersion });
        store.delete(key);
        return {};
      }
      if (body.metadata.resourceVersion !== existing.metadata.resourceVersion) throw new KubernetesApiError(409);
      merge(existing, body);
    }
    store.get(key).metadata.resourceVersion = String(++revision);
    return structuredClone(store.get(key));
  });
  const client: KubernetesClient = { namespace: 'games', logs: vi.fn(), request: request as KubernetesClient['request'] };
  return {
    repo: new KubernetesServerSpecRepository(client, { domain: 'play.test', storageClass: 'my-longhorn', worldSize: '4Gi' }),
    client, store, failNext: (op: string) => { fail = op; }, request,
  };
}
