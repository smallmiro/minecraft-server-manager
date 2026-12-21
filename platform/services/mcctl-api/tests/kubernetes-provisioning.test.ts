import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InClusterKubernetesClient, KubernetesApiError, KubernetesRuntimeAdapter,
  KubernetesServerSpecRepository, RuntimeUnavailableError, ServerSpecError,
} from '@minecraft-docker/shared';
import { buildApp } from '../src/app.js';

describe('Kubernetes provisioning through the management API', () => {
  beforeEach(() => {
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_SERVER_NAMESPACE', 'games');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  async function fixture() {
    const app = await buildApp({ logger: false });
    const repo = app.container.serverSpecs!;
    expect(repo).toBeInstanceOf(KubernetesServerSpecRepository);
    const write = vi.spyOn(repo, 'write').mockResolvedValue();
    const erase = vi.spyOn(repo, 'delete').mockResolvedValue({ movedWorlds: [], deletedWorlds: [] });
    const runtime = app.container.containerRuntime();
    expect(runtime).toBeInstanceOf(KubernetesRuntimeAdapter);
    const start = vi.spyOn(runtime, 'start').mockResolvedValue({ success: true });
    const remove = vi.spyOn(runtime, 'remove').mockResolvedValue({ success: true });
    const post = (params = {}) => app.inject({ method: 'POST', url: '/api/servers',
      payload: { name: 'alpine', type: 'VANILLA', version: '1.21.1', ...params } });
    const del = (query = '') => app.inject({ method: 'DELETE', url: '/api/servers/alpine' + query });
    return { app, write, erase, post, del, start, remove };
  }

  it('writes a cluster spec, honors no-start and reports a start failure after a successful write', async () => {
    const { app, write, start, post } = await fixture();
    try {
      expect((await post({ autoStart: false, seed: '641' })).statusCode).toBe(201);
      expect(write).toHaveBeenCalledWith(expect.objectContaining({
        name: 'alpine', world: { level: 'alpine', storage: 'data' }, env: expect.objectContaining({ SEED: '641' }),
      }), { create: true });
      expect(start).not.toHaveBeenCalled();
      start.mockResolvedValue({ success: false, reason: 'unavailable' });
      expect((await post()).json()).toMatchObject({ warning: expect.any(String), server: { status: 'created' } });
      expect(start).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });

  it('distinguishes conflicts, missing world, and denied API access without a host lookup', async () => {
    const { app, write, start, post } = await fixture();
    try {
      write.mockRejectedValueOnce(new ServerSpecError('already_exists', 'duplicate'))
        .mockRejectedValueOnce(new RuntimeUnavailableError('unavailable'));
      expect((await post()).statusCode).toBe(409);
      expect((await post()).statusCode).toBe(503);
      const request = vi.spyOn(InClusterKubernetesClient.prototype, 'request')
        .mockRejectedValueOnce(new KubernetesApiError(404)).mockRejectedValueOnce(new KubernetesApiError(403));
      expect((await post({ worldName: 'missing' })).statusCode).toBe(400);
      expect((await post({ worldName: 'missing' })).statusCode).toBe(503);
      expect(request).toHaveBeenCalledWith('persistentvolumeclaims', expect.any(Object));
      expect(start).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('checks ownership before removing a workload and keeps the world', async () => {
    const { app, erase, del, remove } = await fixture();
    try {
      expect((await del('?deleteWorld=true')).statusCode).toBe(400);
      erase.mockRejectedValueOnce(new ServerSpecError('not_found', 'missing'));
      expect((await del()).statusCode).toBe(404);
      expect(remove).not.toHaveBeenCalled();
      remove.mockResolvedValueOnce({ success: false, reason: 'unavailable' });
      expect((await del()).statusCode).toBe(503);
      expect(erase.mock.calls.every(([, opts]) => opts?.dryRun)).toBe(true);
      expect((await del()).statusCode).toBe(200);
      expect(erase).toHaveBeenLastCalledWith('alpine', { deleteWorld: false });
    } finally { await app.close(); }
  });
});
