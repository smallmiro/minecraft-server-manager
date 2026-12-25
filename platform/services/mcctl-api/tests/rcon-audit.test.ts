import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { FastifyInstance } from 'fastify';
vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@minecraft-docker/shared')>(),
  containerExistsAsync: async (name: string) => name === 'mc-survival',
}));

import { FakeServerConsole } from './fake-console.js';

describe('RCON audit log (#1116)', () => {
  let root: string;
  let app: FastifyInstance;
  let serverConsole: FakeServerConsole;
  const headers = { 'x-api-key': 'rcon-audit-test', 'x-mcctl-client': 'mcp' };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-rcon-audit-'));
    vi.stubEnv('MCCTL_ROOT', root);
    vi.stubEnv('AUTH_MODE', 'api-key');
    vi.stubEnv('AUTH_API_KEY', headers['x-api-key']);
    const { buildApp } = await import('../src/app.js');
    app = await buildApp({
      container: {
        serverConsole: () => serverConsole,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    serverConsole = new FakeServerConsole();
    await app.container.auditLogRepository().deleteOlderThan(new Date(Date.now() + 60_000));
  });

  const exec = (url: string, command: string) => app.inject({ method: 'POST', url, headers, payload: { command } });
  const entries = () => app.container.auditLogRepository().findAll({ action: 'server.rcon' as never });

  it.each(['/api/servers/survival/exec', '/servers/survival/console/exec', '/servers/mc-survival/console/exec'])(
    'POST %s records the whole command except passwords, and runs it unchanged', async (url) => {
      expect((await exec(url, 'op Steve')).statusCode).toBe(200);
      expect((await exec(url, 'authme register Steve hunter2')).statusCode).toBe(200);
      expect(serverConsole.calls.map((c) => c.args)).toEqual([['op Steve'], ['authme register Steve hunter2']]);

      const logs = await entries();
      expect(logs.map((l) => l.details?.['command']).sort()).toEqual(['authme register Steve ***', 'op Steve']);
      for (const log of logs) {
        expect(log).toMatchObject({ actor: 'mcp:remote', targetType: 'server', targetName: 'survival', status: 'success' });
      }
    });

  it.each(['/api/servers/survival/exec', '/servers/survival/console/exec'])(
    'POST %s records a command that failed', async (url) => {
      serverConsole.reply = async () => ({ exitCode: 1, stdout: '', stderr: 'dial tcp: connection refused' });
      await exec(url, 'list');
      serverConsole.reply = async () => { throw new Error('Command failed: docker exec mc-survival rcon-cli -- login hunter2'); };
      expect((await exec(url, 'login hunter2')).statusCode).toBe(500);
      const logs = await entries();
      expect(logs.map((l) => l.status)).toEqual(['failure', 'failure']);
      expect(JSON.stringify(logs.map((l) => l.toJSON()))).not.toContain('hunter2');
      expect(logs.some((l) => l.errorMessage?.includes('exit code 1'))).toBe(true);
    });

  it.each(['/api/servers/survival/exec', '/servers/survival/console/exec'])(
    'POST %s refuses a NUL byte, which no process argument can hold', async (url) => {
      expect((await exec(url, 'login hunter2\0')).statusCode).toBe(400);
      expect(serverConsole.calls).toEqual([]);
    });

  it('does not record an unknown server', async () => {
    expect((await exec('/api/servers/ghost/exec', 'list')).statusCode).toBe(404);
    expect(await entries()).toEqual([]);
  });
});
