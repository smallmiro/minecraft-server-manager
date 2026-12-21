import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

describe('capability contract', () => {
  let app: FastifyInstance;
  const hostBackup = vi.fn(() => { throw new Error('host backup initialized'); });
  const hostConfig = vi.fn(() => { throw new Error('host config initialized'); });
  beforeAll(async () => {
    vi.stubEnv('MCCTL_ROUTER_ADDRESS', '192.0.2.10');
    vi.stubEnv('MCCTL_TAILSCALE_ENABLED', 'true');
    vi.stubEnv('MCCTL_TAILSCALE_HOSTNAME', 'my-router');
    vi.stubEnv('MCCTL_PLAYIT_ENABLED', 'false');
    vi.stubEnv('PLAYIT_SECRET_KEY', 'private-fixture');
    app = await buildApp({ container: {
      runtimeKind: 'kubernetes', gameDomain: 'game.test',
    } });
    await app.ready();
  });
  afterAll(async () => { await app.close(); vi.unstubAllEnvs(); });

  it('reports deployment inputs without secrets or a fabricated tunnel health state', async () => {
    const result = await app.inject({ url: '/api/capabilities' });
    expect(result.statusCode).toBe(200);
    expect(result.body).not.toContain('private-fixture');
    expect(result.json()).toMatchObject({
      runtime: 'kubernetes', features: { servers: true, logs: true, rcon: true, worlds: false, backups: false },
      connections: {
        gameDomain: 'game.test', routerAddress: '192.0.2.10',
        tailscale: { configured: true, hostname: 'my-router' }, playit: { configured: false },
      },
    });
    expect(result.json().connections.playit).toEqual({ configured: false });
  });

  it.each([
    ['/api/router/status', 'router'], ['/api/worlds', 'worlds'],
    ['/api/servers/demo/ops', 'players'], ['/api/servers/demo/players/live', 'players'],
    ['/api/servers/demo/files', 'files'], ['/api/servers/demo/mods', 'mods'],
    ['/api/tailscale/status', 'hostServices'], ['/api/playit/status', 'hostServices'],
    ['/api/platform-settings', 'platformSettings'], ['/api/backup/status', 'backups'],
    ['/api/servers/demo/config-snapshots', 'configSnapshots'],
  ])('rejects %s independently of the UI', async (url, capability) => {
    const result = await app.inject({ url: url + '?ignored=true' });
    expect(result.statusCode, result.body).toBe(501);
    expect(result.json()).toMatchObject({ error: 'UnsupportedCapability', capability, message: expect.any(String) });
  });

  it('does not construct host schedulers while exposing schedule metadata', async () => {
    const isolated = await buildApp({ container: {
      runtimeKind: 'kubernetes', worldBackupPort: hostBackup, configSnapshotUseCase: hostConfig,
    } });
    try {
      for (const url of ['/api/backup/schedules', '/api/config-snapshot-schedules']) {
        expect((await isolated.inject({ url })).statusCode).toBe(200);
      }
      expect(hostBackup).not.toHaveBeenCalled();
      expect(hostConfig).not.toHaveBeenCalled();
    } finally { await isolated.close(); }
  });
});
