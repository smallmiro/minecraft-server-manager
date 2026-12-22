import { createServer, request as httpRequest, type RequestOptions } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { RuntimeQueryTimeoutError, RuntimeUnavailableError } from '../src/application/ports/outbound/IContainerRuntimePort.js';
import { asyncRuntimeContract, serverWorkload, type RuntimeScenario } from '../src/testing/runtimeContract.js';
import { createKubernetesRuntime, KubernetesServerConsoleAdapter, InClusterKubernetesClient, KubernetesApiError, type KubernetesRequest, type KubernetesClient } from '../src/infrastructure/adapters/kubernetes/index.js';

const labels = { 'io.mcctl.role': 'server', 'io.mcctl.server': 'alpha' };
const namespace = 'games';
const annotation = 'mc-router.itzg.me/externalServerName';

function fake({ workloads, failure }: RuntimeScenario = { workloads: [serverWorkload('alpha', 'running')] }) {
  const sets = workloads.filter(w => w.role === 'server').map(w => ({
    metadata: {
      namespace, name: w.name, uid: 's', resourceVersion: '3',
      annotations: { [annotation]: w.hostname },
      labels: { ...labels, 'io.mcctl.server': w.name.slice(3) },
    },
    spec: { replicas: w.status === 'exited' ? 0 : 1, serviceName: w.name },
  }));
  const pod = {
    metadata: { name: 'mc-alpha-0', uid: 'p', resourceVersion: '4', namespace, labels: { ...labels }, ownerReferences: [{ uid: 's', kind: 'StatefulSet', controller: true }] },
    status: { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] },
  };
  const service = { metadata: { namespace, name: 'mc-alpha', labels }, spec: {
    type: 'ClusterIP', ports: [{ name: 'rcon', port: 25575 }], selector: labels,
  } };
  const request = vi.fn(async (resource: string, opts: KubernetesRequest = {}) => {
    if (failure === 'hang') throw new RuntimeQueryTimeoutError('timeout');
    if (failure === 'unavailable') throw new KubernetesApiError(403);
    if (resource === 'pods') return opts.name ? pod : { items: [pod] };
    if (resource === 'services') return service;
    if (resource === 'secrets') return { metadata: service.metadata, data: { RCON_PASSWORD: Buffer.from('test').toString('base64') } };
    if (resource !== 'statefulsets') throw Error(resource);
    if (!opts.name) return { items: sets };
    const set = sets.find(s => s.metadata.name === opts.name);
    if (!set) throw new KubernetesApiError(404);
    if (opts.method === 'DELETE') sets.splice(sets.indexOf(set), 1);
    if (opts.method === 'PATCH') Object.assign(set.spec, (opts.body as typeof set).spec);
    return set;
  });
  const logs = vi.fn(async (name: string, query: Record<string, string>, onChunk: (data: string) => void, _signal?: AbortSignal) => {
    onChunk(workloads.find(w => name === w.name + '-0')!.logs!.slice(-Number(query.tailLines)).join('\n'));
  });
  const client: KubernetesClient = { namespace, request: request as KubernetesClient['request'], logs };
  return { ...createKubernetesRuntime(namespace, client), sets, pod, service, request, logs };
}

asyncRuntimeContract('Kubernetes', scenario => fake(scenario).runtime);

describe('Kubernetes runtime', () => {
  it.each(['', 'A', '..', 'a/../b', 'name-', 'a'.repeat(64)])('rejects invalid namespace %s', ns => {
    expect(() => createKubernetesRuntime(ns)).toThrow();
  });

  it('cannot switch namespaces, even when passed another client', () => {
    expect(() => createKubernetesRuntime('management', fake().client)).toThrow();
  });

  it('maps readiness, failure and scale-to-zero independently and filters foreign data', async () => {
    const { runtime, sets, pod } = fake();
    expect(await runtime.getStatusAsync('mc-alpha')).toBe('running');
    pod.status.conditions = [];
    expect(await runtime.getStatusAsync('mc-alpha')).toBe('created');
    pod.status.phase = 'Failed';
    expect(await runtime.getStatusAsync('mc-alpha')).toBe('dead');
    sets[0]!.spec.replicas = 0;
    expect(await runtime.getStatusAsync('mc-alpha')).toBe('exited');
    sets[0]!.metadata.namespace = 'elsewhere';
    expect(await runtime.listAsync()).toEqual([]);
    expect(await runtime.start('mc-alpha')).toMatchObject({ success: false, reason: 'not_found' });
  });

  it('lists only matching workloads and protects against foreign Pods', async () => {
    const { runtime, pod, logs } = fake({ workloads: [serverWorkload('alpha', 'running', { hostname: 'a.example.test' }), serverWorkload('beta', 'exited')] });
    expect(await runtime.listAsync({ running: true })).toEqual(['mc-alpha']);
    expect((await runtime.listStates()).get('mc-alpha')).toEqual({ status: 'running', health: 'healthy', hostname: 'a.example.test' });
    pod.metadata.ownerReferences[0]!.uid = 'alien';
    await expect(runtime.getLogsAsync('mc-alpha')).rejects.toThrow();
    expect(logs).not.toHaveBeenCalled();
  });

  it('restarts an OnDelete workload by replacing only the owned Pod', async () => {
    const { runtime, sets, pod, request } = fake();
    Object.assign(sets[0]!.spec, { updateStrategy: { type: 'OnDelete' } });
    expect(await runtime.restart('mc-alpha')).toEqual({ success: true });
    expect(request).toHaveBeenCalledWith('pods', {
      name: 'mc-alpha-0', method: 'DELETE', body: { preconditions: { uid: 'p', resourceVersion: '4' } },
    });
    request.mockClear();
    pod.metadata.ownerReferences[0]!.uid = 'other';
    expect(await runtime.restart('mc-alpha')).toMatchObject({ success: false, reason: 'conflict' });
    expect(request.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false);
  });

  it('preserves stopped replicas on recreate and uses revision-checked patches for restart', async () => {
    const { runtime, request } = fake();
    expect(await runtime.recreate('mc-alpha', { ifNotRunning: true })).toEqual({ success: true, skipped: 'running' });
    await runtime.restart('mc-alpha');
    expect(request).toHaveBeenCalledWith('statefulsets', expect.objectContaining({
      method: 'PATCH', body: { metadata: { resourceVersion: '3' }, spec: { replicas: 1, template: { metadata: { annotations: expect.any(Object) } } } },
    }));
    await runtime.stop('mc-alpha');
    expect((await runtime.recreate('mc-alpha')).success).toBe(true);
    expect(await runtime.getStatusAsync('mc-alpha')).toBe('exited');
  });

  it('rejects unavailable queries without an empty result or a cluster-wide retry', async () => {
    const { runtime, request } = fake({ workloads: [], failure: 'unavailable' });
    await expect(runtime.listAsync()).rejects.toMatchObject({ status: 403 });
    expect(request.mock.calls.filter(([resource]) => resource === 'statefulsets')).toHaveLength(1);
    expect(await runtime.start('mc-alpha')).toMatchObject({ reason: 'unavailable' });
    expect(() => runtime.list()).toThrow(RuntimeUnavailableError);
  });

  it('follows logs only on the expected Pod and propagates cancellation', async () => {
    const { runtime, logs } = fake();
    const control = new AbortController();
    const onExit = vi.fn();
    logs.mockImplementation(async (_, query, onChunk, signal) => {
      expect(query).toMatchObject({ follow: 'true', tailLines: '9', container: 'minecraft' });
      onChunk('hello');
      expect(signal?.aborted).toBe(true);
      throw signal?.reason;
    });
    await runtime.followLogs('mc-alpha', () => control.abort(), control.signal, { tail: 9, onExit });
    expect(logs.mock.calls[0]?.[0]).toBe('mc-alpha-0');
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('only uses the internal Service with matching Secret for RCON', async () => {
    const { console: rcon, service } = fake();
    expect(await rcon.getEndpoint('mc-alpha')).toEqual({ host: 'mc-alpha.games.svc', port: 25575, password: 'test' });
    service.spec.type = 'ExternalName';
    expect(await rcon.getEndpoint('mc-alpha')).toBeNull();
    expect((await rcon.command('mc-alpha', ['list'])).exitCode).toBe(1);
  });

  it('rejects path traversal before touching the service account', async () => {
    const client = new InClusterKubernetesClient('games');
    for (const name of ['..', '../pods', 'x?foo', 'x/log', '']) {
      await expect(client.request('services', { name })).rejects.toThrow(/name/);
    }
  });
});

describe('Kubernetes client and runtime boundaries', () => {
  it('translates Docker lookbacks to Kubernetes seconds and preserves ISO timestamps', async () => {
    const { runtime, logs } = fake({ workloads: [serverWorkload('alpha', 'running', { logs: ['ts One', 'ts Two'] })] });
    expect(await runtime.readLogs('mc-alpha', { since: '24h', tail: 2 })).toEqual(['ts One', 'ts Two']);
    expect(logs.mock.calls[0]?.[1]).toMatchObject({ sinceSeconds: '86400', tailLines: '2', timestamps: 'true' });
    const since = new Date().toISOString();
    await runtime.readLogs('mc-alpha', { since, tail: 3 });
    expect(logs.mock.calls[1]?.[1]).toMatchObject({ sinceTime: since, tailLines: '3' });
  });

  it('does not treat a missing server or conflict as an unavailable cluster', async () => {
    const { runtime, request } = fake();
    expect(await runtime.start('mc-ghost')).toMatchObject({ success: false, reason: 'not_found' });
    request.mockRejectedValueOnce(new KubernetesApiError(409));
    expect(await runtime.stop('mc-alpha')).toMatchObject({ success: false, reason: 'conflict' });
  });

  it('does not leak the RCON password even when a connection fails', async () => {
    const { client } = fake();
    const send = vi.fn(async () => 'There are 1 of a max of 20 players online: Steve');
    const adapter = new KubernetesServerConsoleAdapter(client, send);
    expect(await adapter.listPlayers('mc-alpha')).toMatchObject({ online: 1 });
    expect(send).toHaveBeenCalledWith({ host: 'mc-alpha.games.svc', port: 25575, password: 'test' }, 'list', undefined);
    send.mockRejectedValueOnce(new Error('password=test'));
    const result = await adapter.command('mc-alpha', ['say', 'Hi']);
    expect(result.exitCode).toBe(1);
    expect(JSON.stringify(result)).not.toContain('password=test');
  });

  it('scopes all HTTP requests, refreshes tokens and aborts a streaming request', async () => {
    const seen: string[] = [];
    const marker = new AbortController();
    const closed = new AbortController();
    const server = createServer((req, res) => {
      seen.push(req.url!);
      if (req.url?.includes('/log?')) {
        res.on('close', () => closed.abort());
        res.write('hello\n');
      } else if (req.url?.endsWith('/pods')) {
        res.writeHead(403).end('privileged diagnostics');
      } else if (!req.url?.endsWith('/jobs')) {
        res.end(JSON.stringify({ token: req.headers.authorization }));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Expected TCP server');
    let revision = 0;
    const transport = (options: RequestOptions) => {
      expect(options.hostname).toBe('kubernetes.default.svc');
      return httpRequest({ ...options, hostname: '127.0.0.1', port: address.port });
    };
    const client = new InClusterKubernetesClient('games', 150, async () =>
      ({ token: 't' + ++revision, ca: Buffer.from('ca') }), transport);
    try {
      expect(await client.request('statefulsets', { name: 'mc-alpha' })).toEqual({ token: 'Bearer t1' });
      expect(await client.request('secrets', { name: 'mc-alpha' })).toEqual({ token: 'Bearer t2' });
      await expect(client.request('pods')).rejects.toMatchObject({ status: 403 });
      await expect(client.request('jobs')).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
      const closedPromise = once(closed.signal, 'abort');
      await expect(client.logs('mc-alpha-0', { follow: 'true' }, () => marker.abort(), marker.signal)).rejects.toThrow();
      await closedPromise;
      expect(seen).toEqual([
        '/apis/apps/v1/namespaces/games/statefulsets/mc-alpha',
        '/api/v1/namespaces/games/secrets/mc-alpha',
        '/api/v1/namespaces/games/pods',
        '/apis/batch/v1/namespaces/games/jobs',
        '/api/v1/namespaces/games/pods/mc-alpha-0/log?follow=true',
      ]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
