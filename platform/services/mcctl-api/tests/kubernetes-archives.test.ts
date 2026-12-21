import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';

describe('cluster archive operations', () => {
  const job = { id: 'copy01', world: 'alpine', action: 'backup' };
  async function setup(enabled = true) {
    const result = { id: job.id, status: 'running' as const };
    const run = vi.fn(async () => result);
    const history = vi.fn(async () => [{ ...job, status: 'succeeded' as const, action: 'map',
      createdAt: '2026-01-01T00:00:00Z', result: { maps: ['overworld'] } }]);
    const app = await buildApp({ logger: false, container: {
      runtimeKind: 'kubernetes', worldJobs: { run, listWorlds: async () => [{ world: 'alpine', claim: 'pvc', server: 'alpha', locked: false }] },
      operationHistory: history, archivesEnabled: enabled, mapOrigin: enabled ? 'http://maps.games:8080' : undefined,
      worldBackupPort: () => ({}) as never,
      mapRenderer: () => ({ renderWorld: async world => ({ world, maps: ['overworld'], webroot: '/web', entry: '/web/index.html' }) }),
    } });
    const submit = (payload: object) => app.inject({ url: '/api/worlds/jobs', method: 'POST', payload });
    return { app, run, submit };
  }

  it('exposes the journal, map status and safe operations only', async () => {
    const { app, run, submit } = await setup();
    try {
      expect((await app.inject('/api/capabilities')).json().features).toMatchObject({ backups: true, blueMap: true });
      expect((await app.inject('/api/worlds/jobs/history')).json().jobs).toHaveLength(1);
      expect((await app.inject('/api/worlds/alpine/map/status')).json()).toMatchObject({ rendered: true, maps: ['overworld'] });
      expect((await submit({ ...job, command: ['bad'], stop: true })).statusCode).toBe(202);
      expect(run).toHaveBeenCalledWith({ ...job, stop: true });
      expect((await submit({ ...job, action: 'map' })).statusCode).toBe(202);
      const restore = { ...job, action: 'restore', backupId: 'b1' };
      expect((await submit(restore)).statusCode).toBe(400);
      expect((await submit({ ...restore, confirm: true, backupId: '../bad' })).statusCode).toBe(400);
      expect((await submit({ ...restore, confirm: true })).statusCode).toBe(202);
      expect(run).toHaveBeenCalledWith(restore);
      for (const [path, payload] of [['push', {}], ['restore', { commitHash: 'somebackup' }]] as const) {
        expect((await app.inject({ method: 'POST', url: '/api/backup/' + path, payload })).statusCode).toBe(400);
      }
    } finally { await app.close(); }
  });

  it('never dispatches archive jobs when only migration is configured', async () => {
    const { app, submit, run } = await setup(false);
    try {
      expect((await submit(job)).statusCode).toBe(501);
      expect((await submit({ ...job, action: 'map' })).statusCode).toBe(501);
      expect(run).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('reuses the map render endpoint without a host world directory', async () => {
    const { app } = await setup();
    try {
      const res = await app.inject({ url: '/api/worlds/alpine/map/render', method: 'POST', payload: {} });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ world: 'alpine', maps: ['overworld'] });
    } finally { await app.close(); }
  });
});
