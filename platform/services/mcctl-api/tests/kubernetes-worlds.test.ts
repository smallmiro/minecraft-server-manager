import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimeUnavailableError, ServerSpecError } from '@minecraft-docker/shared';
import { buildApp } from '../src/app.js';

afterEach(() => vi.unstubAllEnvs());

describe('cluster world operations', () => {
  const job = { id: 'move-01', action: 'inspect', sourceServer: 'alpine', sourceClaim: 'source-data', world: 'map1' };
  async function setup() {
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_SERVER_NAMESPACE', 'games');
    vi.stubEnv('MCCTL_JOB_IMAGE', 'example.test/api:worker');
    const listWorlds = vi.fn(async () => [{ world: 'map1', server: 'alpine', claim: 'pvc-1', locked: false }]);
    const run = vi.fn(async (_input: unknown): Promise<import('@minecraft-docker/shared').KubernetesWorldJobResult> => ({ id: job.id, status: 'running' as const }));
    const assign = vi.fn(async () => {});
    const app = await buildApp({ logger: false, container: {
      worldJobs: { listWorlds, run },
      worldAssignmentPort: () => ({ assign }) as never,
    } });
    const submit = (payload: object) => app.inject({ url: '/api/worlds/jobs', method: 'POST', payload });
    return { app, submit, run, listWorlds, assign };
  }

  it('lists claims and assignments and refuses unsupported host paths', async () => {
    const { app, assign } = await setup();
    try {
      expect((await app.inject('/api/capabilities')).json().features.worlds).toBe(true);
      expect((await app.inject('/api/worlds')).json()).toMatchObject({
        worlds: [{ name: 'map1', servers: ['alpine'], path: 'pvc://pvc-1' }],
      });
      expect((await app.inject('/api/worlds/missing')).statusCode).toBe(404);
      expect((await app.inject('/api/worlds/map1/stats')).statusCode).toBe(501);
      expect((await app.inject({ method: 'DELETE', url: '/api/worlds/map1' })).statusCode).toBe(501);
      expect((await app.inject({ method: 'POST', url: '/api/worlds/map1/assign', payload: { serverName: 'alpine' } })).statusCode).toBe(200);
      expect(assign).toHaveBeenCalledWith('map1', 'alpine');
    } finally { await app.close(); }
  });

  it('requires an explicit copy, excludes arbitrary Job parameters and supports repeat polling', async () => {
    const { app, submit, run } = await setup();
    try {
      expect((await submit({ ...job, sourceClaim: '../secret' })).statusCode).toBe(400);
      expect((await submit({ ...job, action: 'migrate' })).statusCode).toBe(400);
      expect(run).not.toHaveBeenCalled();
      for (let i = 0; i < 2; i++) {
        expect((await submit({ ...job, image: 'other', command: ['other'] })).statusCode).toBe(202);
      }
      expect(run.mock.calls[0]?.[0]).toEqual({ ...job, id: job.id + '-inspect' });
      expect(run.mock.calls[1]?.[0]).toEqual({ ...job, id: job.id + '-inspect' });
    } finally { await app.close(); }
  });

  it('distinguishes operation conflict, missing volume and access failure', async () => {
    const { app, submit, run } = await setup();
    try {
      run.mockRejectedValueOnce(new ServerSpecError('conflict', 'locked'))
        .mockRejectedValueOnce(new ServerSpecError('not_found', 'missing'))
        .mockRejectedValueOnce(new RuntimeUnavailableError('denied'));
      for (const status of [409, 404, 503]) expect((await submit(job)).statusCode).toBe(status);
    } finally { await app.close(); }
  });

  it('blocks a conflicting source before allocating a target claim', async () => {
    const { app, submit, run } = await setup();
    try {
      run.mockResolvedValueOnce({ id: 'move-01-inspect', status: 'succeeded', result: { conflicts: ['duplicate'] } });
      expect((await submit({ ...job, action: 'migrate', confirm: true })).statusCode).toBe(409);
      expect(run).toHaveBeenCalledExactlyOnceWith({ ...job, id: job.id + '-inspect' });
    } finally { await app.close(); }
  });
});
