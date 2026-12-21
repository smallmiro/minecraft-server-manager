import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { AuditActionEnum, BackupSchedule, ConfigSnapshot, ConfigSnapshotSchedule, ServerName } from '@minecraft-docker/shared';
import { Container } from '../../src/infrastructure/di/container.js';
import { runCli } from './helpers.js';

describe('external Kubernetes management CLI', () => {
  let root: string, server: Server, url: string;
  const key = 'private-fixture-key';
  const requests: Array<{ method?: string; path?: string; client?: string | string[]; role?: string | string[]; key?: string | string[]; body: unknown }> = [];
  const serverName = ServerName.create('survival');
  const backup = BackupSchedule.create({ name: 'daily', cronExpression: '0 3 * * *' });
  const snapshot = ConfigSnapshot.create(serverName, []);
  const schedule = ConfigSnapshotSchedule.create({ name: 'daily', serverName, cronExpression: '0 3 * * *' });
  const dbs = ['data/audit.db', 'backups/meta/backup-schedules.db', 'backups/meta/config-snapshots.db'];
  let status: number;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'external-cli-'));
    requests.length = 0;
    status = 200;
    server = createServer(async (req, res) => {
      let data = '';
      for await (const chunk of req) data += chunk;
      requests.push({ role: req.headers['x-role'], client: req.headers['x-mcctl-client'], method: req.method, path: req.url, key: req.headers['x-api-key'], body: data && JSON.parse(data) });
      res.writeHead(status, { 'content-type': 'application/json' });
      if (status === 204 || req.url?.endsWith('/empty')) return res.end();
      if (status !== 200) return res.end(JSON.stringify({ message: key }));
      if (req.url?.includes('audit-logs')) return res.end(JSON.stringify({ deleted: 1, logs: [{}], total: 1 }));
      if (req.url?.includes('/backup/')) return res.end(JSON.stringify(backup));
      return res.end(JSON.stringify(req.url?.includes('snapshot-schedules') ? schedule : snapshot));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('missing address');
    url = 'http://127.0.0.1:' + addr.port + '/admin/';
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_API_URL', url);
    vi.stubEnv('MCCTL_API_KEY', key);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const cli = (args: string[]) => runCli([...args, '--json', '--root', root]);

  it('routes commands through authenticated endpoints without host initialization or SQLite', async () => {
    for (const command of [
      ['backup', 'schedule', 'add', '--cron', 'daily'],
      ['config-snapshot', 'schedule', 'add', '--server', 'survival', '--name', 'daily', '--cron', '0 3 * * *'],
      ['config-snapshot', 'create', 'survival'],
      ['audit', 'purge', '--days', '7', '--force'],
    ]) {
      const result = await cli(command);
      expect(result.exitCode, result.stdout + result.stderr).toBe(0);
    }
    await Container.create(root).auditLogPort.log({
      actor: 'cli:local', action: AuditActionEnum.SERVER_START, targetType: 'server',
      targetName: 'survival', status: 'success', details: null,
    });
    expect(requests.map(r => r.method + ' ' + r.path?.split('?')[0])).toEqual([
      'POST /admin/api/backup/schedules',
      'POST /admin/api/config-snapshot-schedules',
      'POST /admin/api/servers/survival/config-snapshots',
      'GET /admin/api/audit-logs',
      'DELETE /admin/api/audit-logs',
      'POST /admin/api/audit-logs',
    ]);
    expect(requests.every(r => r.key === key)).toBe(true);
    expect(requests.every(r => r.client === 'cli')).toBe(true);
    expect(requests.every(r => r.role === undefined)).toBe(true);
    expect(requests[1]?.body).toMatchObject({ serverName: 'survival', cronExpression: '0 3 * * *' });
    expect(readdirSync(root)).toEqual([]);
  });

  it('retains server ownership on snapshot restore/delete and routes scheduler changes', async () => {
    const c = Container.create(root);
    await c.backupScheduleUseCase.enable(backup.id);
    await c.backupScheduleUseCase.remove(backup.id);
    await c.configSnapshotScheduleUseCase.disable(schedule.id);
    await c.configSnapshotScheduleUseCase.delete(schedule.id);
    await c.configSnapshotUseCase.restore(snapshot.id, true);
    await c.configSnapshotUseCase.delete(snapshot.id);
    expect(requests.map(r => r.method + ' ' + r.path)).toEqual([
      'PATCH /admin/api/backup/schedules/' + backup.id + '/toggle',
      'DELETE /admin/api/backup/schedules/' + backup.id,
      'PATCH /admin/api/config-snapshot-schedules/' + schedule.id + '/toggle',
      'DELETE /admin/api/config-snapshot-schedules/' + schedule.id,
      'GET /admin/api/config-snapshots/' + snapshot.id,
      'POST /admin/api/servers/survival/config-snapshots/' + snapshot.id + '/restore',
      'GET /admin/api/config-snapshots/' + snapshot.id,
      'DELETE /admin/api/servers/survival/config-snapshots/' + snapshot.id,
    ]);
    expect(requests[5]?.body).toMatchObject({ force: true });
    expect(readdirSync(root)).toEqual([]);
  });

  it.each([
    [401, /authentication/i], [403, /permission/i], [503, /unavailable/i],
    [302, /redirect|302/i], [0, /unavailable/i],
  ] as const)('rejects failures (%d) without leaking secrets or using local DBs', async (code, expected) => {
    for (const db of dbs) {
      mkdirSync(dirname(join(root, db)), { recursive: true });
      writeFileSync(join(root, db), 'sentinel');
    }
    status = code;
    if (!code) server.close();
    const result = await cli(['backup', 'schedule', 'add', '--cron', 'daily']);
    expect(result.exitCode).toBe(1);
    expect(result.stdout + result.stderr).toMatch(expected);
    expect(result.stdout + result.stderr).not.toContain(key);
    const c = Container.create(root);
    await expect(c.configSnapshotUseCase.create('survival')).rejects.toThrow(expected);
    await expect(c.configSnapshotScheduleUseCase.enable('id')).rejects.toThrow(expected);
    await expect(c.auditLogPort.deleteOlderThan(new Date())).rejects.toThrow(expected);
    for (const db of dbs) expect(readFileSync(join(root, db), 'utf8')).toBe('sentinel');
  });

  it.each(['', 'bad-url', 'https://user:' + key + '@example.org', 'http://example.org', 'https://example.org?key=' + key])(
    'rejects invalid configuration before starting writes (%#)', async invalid => {
      vi.stubEnv('MCCTL_API_URL', invalid);
      const result = await cli(['backup', 'schedule', 'add', '--cron', 'daily']);
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain('MCCTL_API_URL');
      expect(result.stdout + result.stderr).not.toContain(key);
      expect(readdirSync(root)).toEqual([]);
    });

  it('handles empty success responses for writes and encodes audit filters', async () => {
    const c = Container.create(root);
    await c.backupScheduleUseCase.remove('empty');
    status = 204;
    await c.configSnapshotScheduleUseCase.delete('schedule');
    status = 200;
    await c.auditLogPort.findByActor('cli:remote');
    await c.auditLogPort.findByTarget('server', 'server+1');
    expect(requests[2]?.path).toContain('actor=cli%3Aremote&limit=200&offset=0');
    expect(requests[3]?.path).toContain('targetType=server&targetName=server%2B1&limit=200&offset=0');
  });

  it('requires credentials and rejects unknown runtimes', async () => {
    vi.stubEnv('MCCTL_API_KEY', '');
    expect((await cli(['backup', 'schedule', 'list'])).exitCode).toBe(1);
    vi.stubEnv('MCCTL_RUNTIME', 'kubernete');
    expect((await cli(['backup', 'schedule', 'list'])).exitCode).toBe(1);
    expect(requests).toHaveLength(0);
    expect(readdirSync(root)).toEqual([]);
  });
});
