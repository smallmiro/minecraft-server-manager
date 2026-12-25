import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { FastifyInstance } from 'fastify';

vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@minecraft-docker/shared')>(),
  serverExistsAsync: async (name: string) => name === 'survival',
}));

describe('passwords in the configuration audit log (#1124)', () => {
  let root: string;
  let app: FastifyInstance;
  const headers = { 'x-api-key': 'config-audit-test' };
  const env = () => join(root, 'servers', 'survival', 'config.env');

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-config-audit-'));
    vi.stubEnv('MCCTL_ROOT', root);
    vi.stubEnv('AUTH_MODE', 'api-key');
    vi.stubEnv('AUTH_API_KEY', headers['x-api-key']);
    mkdirSync(join(root, 'servers', 'survival'), { recursive: true });
    writeFileSync(
      join(root, 'servers', 'survival', 'docker-compose.yml'),
      readFileSync(join(import.meta.dirname, '../../cli/templates/servers/_template/docker-compose.yml'), 'utf-8')
        .replaceAll('mc-template', 'mc-survival').replace('"template.local"', '"survival.local"')
    );
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    writeFileSync(env(), 'MOTD=Hi\nRCON_PASSWORD=old-hunter2\n');
    await app.container.auditLogRepository().deleteOlderThan(new Date(Date.now() + 60_000));
  });

  const patch = async (payload: object) => {
    // Imported late: the config module reads MCCTL_ROOT once.
    const { subscribeAuditLogs } = await import('../src/services/audit-log-service.js');
    const events: unknown[] = [];
    const unsubscribe = subscribeAuditLogs((log) => events.push(log));
    const res = await app.inject({ method: 'PATCH', url: '/api/servers/survival/config', headers, payload });
    unsubscribe();
    const list = await app.inject({ method: 'GET', url: '/api/audit-logs', headers });
    expect(events).toHaveLength(1);
    return { res, seen: JSON.stringify(events) + list.body, logs: list.json().logs };
  };

  it('masks a changed password and keeps the other values', async () => {
    const { res, seen, logs } = await patch({ rconPassword: 'new-hunter2', motd: 'Hello' });
    expect(res.statusCode, res.body).toBe(200);
    expect(readFileSync(env(), 'utf-8')).toContain('new-hunter2');
    expect(seen).not.toContain('hunter2');
    expect(logs[0].details).toMatchObject({
      changedFields: expect.arrayContaining(['rconPassword', 'motd']),
      changes: { rconPassword: '***', motd: { before: 'Hi', after: 'Hello' } },
    });
  });

  it('masks the password of a change that failed', async () => {
    const { ConfigService } = await import('../src/services/ConfigService.js');
    vi.spyOn(ConfigService.prototype, 'updateConfig').mockRejectedValueOnce(new Error('disk full'));
    const { res, seen, logs } = await patch({ rconPassword: 'new-hunter2', motd: 'Hello' });
    expect(res.statusCode).toBe(500);
    expect(seen).not.toContain('hunter2');
    expect(logs[0]).toMatchObject({
      status: 'failure', errorMessage: 'disk full', details: { updates: { rconPassword: '***', motd: 'Hello' } },
    });
  });
});
