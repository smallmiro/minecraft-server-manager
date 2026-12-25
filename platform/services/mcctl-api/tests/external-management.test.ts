import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { FastifyInstance } from 'fastify';
import { ConfigSnapshot, ServerName } from '@minecraft-docker/shared';
import { managementActor } from '../src/lib/management-client.js';

describe('management API for the external CLI', () => {
  let root: string;
  let app: FastifyInstance;
  const headers = { 'x-api-key': 'external-cli-test' };
  const payload = {
    action: 'server.start', targetName: 'survival', targetType: 'server',
    details: null, status: 'success',
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-api-cli-'));
    vi.stubEnv('MCCTL_ROOT', root);
    vi.stubEnv('AUTH_MODE', 'api-key');
    vi.stubEnv('AUTH_API_KEY', headers['x-api-key']);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('authenticates before persisting and controls actor, timestamp and id', async () => {
    const post = { method: 'POST', url: '/api/audit-logs', payload } as const;
    const repo = app.container.auditLogRepository();
    const before = await repo.count();
    expect((await app.inject(post)).statusCode).toBe(401);
    expect((await app.inject({ ...post, headers, payload: { ...payload, action: 'invalid' } })).statusCode).toBe(400);
    expect(await repo.count()).toBe(before);
    const result = await app.inject({ ...post, headers, payload: {
      ...payload, actor: 'api:console', id: 'spoofed', timestamp: '2000-01-01T00:00:00Z',
    } });
    expect(result.statusCode).toBe(204);
    const [entry] = await repo.findAll({ actor: 'cli:remote' });
    expect(entry?.targetName).toBe('survival');
    expect(entry?.id).not.toBe('spoofed');
    expect(entry?.timestamp.getUTCFullYear()).toBeGreaterThan(2000);
    const failure = vi.spyOn(repo, 'logIfAbsent').mockRejectedValueOnce(Error('sensitive database error'));
    const rejected = await app.inject({ ...post, headers });
    failure.mockRestore();
    expect(rejected.statusCode).toBe(500);
    expect(rejected.body).not.toContain('sensitive database error');
  });

  it('attributes scheduler changes to the authenticated CLI and preserves console attribution', async () => {
    const url = '/api/backup/schedules';
    for (const remote of [true, false]) {
      const name = remote ? 'external-backup' : 'console-backup';
      const response = await app.inject({
        method: 'POST', url,
        headers: remote ? { ...headers, 'x-mcctl-client': 'cli' } : headers,
        payload: { name, cron: '0 3 * * *', enabled: false },
      });
      expect(response.statusCode).toBe(201);
      const [entry] = await app.container.auditLogRepository().findAll({ targetName: name });
      expect(entry?.actor).toBe(remote ? 'cli:remote' : 'api:console');
    }
  });

  it('attributes writes to the authenticated MCP client on every kind of route', async () => {
    const mcp = { ...headers, 'x-mcctl-client': 'mcp' };
    const audit = app.container.auditLogRepository();
    mkdirSync(join(root, 'servers', 'survival', 'data'), { recursive: true });
    writeFileSync(join(root, 'servers', 'survival', 'config.env'), '');

    const schedule = await app.inject({
      method: 'POST', url: '/api/backup/schedules', headers: mcp,
      payload: { name: 'mcp-backup', cron: '0 3 * * *', enabled: false },
    });
    expect(schedule.statusCode).toBe(201);
    expect((await audit.findAll({ targetName: 'mcp-backup' }))[0]?.actor).toBe('mcp:remote');

    const world = await app.inject({
      method: 'POST', url: '/api/worlds', headers: mcp, payload: { name: 'mcp-world' },
    });
    expect(world.statusCode).toBe(201);
    expect((await audit.findAll({ targetName: 'mcp-world' }))[0]?.actor).toBe('mcp:remote');

    const mkdir = (extra: Record<string, string>, path: string) => app.inject({
      method: 'POST', url: `/api/servers/survival/files/mkdir?path=${path}`, headers: { ...mcp, ...extra },
    });
    expect((await mkdir({}, '/from-mcp')).statusCode).toBe(200);
    expect(await audit.findAll({ targetName: 'survival', actor: 'mcp:remote' })).toHaveLength(1);
    // The console names its user; that still wins over the client marker.
    expect((await mkdir({ 'x-user': 'steve' }, '/from-user')).statusCode).toBe(200);
    expect(await audit.findAll({ targetName: 'survival', actor: 'api:steve' })).toHaveLength(1);

    expect((await app.inject({
      method: 'POST', url: '/api/worlds', headers: { ...mcp, 'x-api-key': 'wrong' }, payload: { name: 'nope' },
    })).statusCode).toBe(401);
  });

  it('treats the client header as a marker only: no valid key, no client actor', () => {
    const request = (mode: string, sent: Record<string, string>) =>
      ({ server: { authConfig: { mode, apiKey: 'k' } }, headers: sent }) as never;
    expect(managementActor(request('api-key', { 'x-api-key': 'k', 'x-mcctl-client': 'mcp' }))).toBe('mcp:remote');
    expect(managementActor(request('api-key', { 'x-api-key': 'k', 'x-mcctl-client': 'cli' }))).toBe('cli:remote');
    for (const sent of [
      { 'x-mcctl-client': 'mcp' },
      { 'x-mcctl-client': 'mcp', 'x-api-key': 'wrong' },
      { 'x-mcctl-client': 'constructor', 'x-api-key': 'k' },
      { 'x-api-key': 'k' },
    ]) expect(managementActor(request('api-key', sent))).toBe('api:console');
    expect(managementActor(request('disabled', { 'x-api-key': 'k', 'x-mcctl-client': 'mcp' }))).toBe('api:console');
  });

  it('gates Kubernetes purge by API policy, without trusting client role claims', async () => {
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('AUTH_CLI_AUDIT_PURGE', 'false');
    const req = {
      method: 'DELETE', url: '/api/audit-logs',
      headers: { ...headers, 'x-mcctl-client': 'cli' },
      payload: { before: new Date().toISOString(), dryRun: true },
    } as const;
    expect((await app.inject(req)).statusCode).toBe(403);
    expect((await app.inject({ ...req, headers: { ...req.headers, 'x-role': 'admin' } })).statusCode).toBe(403);
    expect((await app.inject({ ...req, headers: { ...headers, 'x-role': 'admin' } })).statusCode).toBe(403);
    vi.stubEnv('AUTH_CLI_AUDIT_PURGE', 'true');
    expect((await app.inject({ ...req, headers: { 'x-mcctl-client': 'cli' } })).statusCode).toBe(401);
    expect((await app.inject(req)).statusCode).toBe(200);
    expect((await app.inject({ ...req, headers })).statusCode).toBe(200);
    vi.stubEnv('MCCTL_RUNTIME', undefined);
    vi.stubEnv('AUTH_CLI_AUDIT_PURGE', undefined);
  });

  it('resolves snapshot IDs for server-scoped writes without a CLI-side index', async () => {
    const snapshot = ConfigSnapshot.create(ServerName.create('survival'), []);
    await app.container.configSnapshotRepository().save(snapshot);
    const url = '/api/config-snapshots';
    expect((await app.inject({ url })).statusCode).toBe(401);
    const list = await app.inject({ url, headers });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ total: 1, snapshots: [{ id: snapshot.id }] });
    const detail = await app.inject({ url: url + '/' + snapshot.id, headers });
    expect(detail.json()).toMatchObject({ id: snapshot.id, serverName: 'survival' });
    expect((await app.inject({ url: url + '/missing', headers })).statusCode).toBe(404);
  });

  it('authenticates discovery and unsupported routes and attributes server actions', async () => {
    const { buildApp } = await import('../src/app.js');
    const start = vi.fn(async () => ({ success: true }));
    const cluster = await buildApp({ container: {
      runtimeKind: 'kubernetes',
      containerRuntime: () => ({ start }) as never,
    } });
    try {
      for (const url of ['/api/capabilities', '/api/router/status']) {
        expect((await cluster.inject({ url })).statusCode).toBe(401);
      }
      expect((await cluster.inject({ url: '/api/capabilities', headers })).statusCode).toBe(200);
      expect((await cluster.inject({ url: '/api/router/status', headers })).statusCode).toBe(501);
      const result = await cluster.inject({
        method: 'POST', url: '/api/servers/probe/start',
        headers: { ...headers, 'x-mcctl-client': 'cli' },
      });
      expect(result.statusCode).toBe(200);
      const [entry] = await cluster.container.auditLogRepository().findAll({ targetName: 'probe' });
      expect(entry?.actor).toBe('cli:remote');
    } finally { await cluster.close(); }
  });
});
