import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './helpers.js';

describe('external CLI server control', () => {
  let server: Server, root: string;
  const env = { MCCTL_RUNTIME: 'kubernetes', MCCTL_API_KEY: 'fixture-key', MCCTL_API_URL: '', MCCTL_ROOT: '' };
  const calls: Array<{ path: string; body: unknown }> = [];
  let enabled: boolean;
  let worlds: boolean;
  beforeEach(async () => {
    root = env.MCCTL_ROOT = mkdtempSync(join(tmpdir(), 'mcctl-k8s-'));
    calls.length = 0;
    enabled = true;
    worlds = false;
    server = createServer(async (req, res) => {
      if (req.headers['x-api-key'] !== env.MCCTL_API_KEY) return res.writeHead(401).end();
      if (req.url === '/api/capabilities') return res.end(JSON.stringify({
        runtime: 'kubernetes',
        features: { servers: enabled, config: true, hostnames: true, logs: true, rcon: true, worlds, backups: worlds, blueMap: worlds },
        connections: { gameDomain: 'play.test', routerAddress: '192.0.2.1', tailscale: { configured: true, hostname: 'game' }, playit: { configured: false } },
      }));
      let body = '';
      for await (const data of req) body += data;
      calls.push({ path: req.method + ' ' + req.url, body: body && JSON.parse(body) });
      if (req.url === '/api/worlds/jobs') return res.end(JSON.stringify({ status: 'succeeded', id: 'batch1' }));
      if (req.url?.includes('follow=true')) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.write('data: {"type":"server-log","data":{"log":"live"}}\n\n');
        return res.end('data: {"type":"connection-closed","data":{}}\n\n');
      }
      return res.end(JSON.stringify({ success: true, output: 'Done', logs: 'ready', serverName: 'factory' }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('No address');
    env.MCCTL_API_URL = 'http://127.0.0.1:' + addr.port;
  });
  afterEach(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const run = (...args: string[]) => runCli(args, { env: { ...env, HOME: root, PM2_HOME: join(root, '.pm2') } });

  it('shows the configured game routes separately from runtime features', async () => {
    const result = await run('capabilities', '--json');
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      runtime: 'kubernetes', features: { worlds: false },
      connections: { tailscale: { configured: true }, playit: { configured: false } },
    });
    expect((await run('capabilities')).stdout).toContain('192.0.2.1');
    expect(readdirSync(root)).toEqual([]);
  });

  it('uses only authenticated management requests for server lifecycle', async () => {
    for (const args of [
      ['create', 'factory', '-t', 'paper', '-v', '1.21.1', '--no-start'],
      ['list'], ['status', 'factory'], ['start', 'factory'], ['stop', 'factory'], ['restart', 'factory'],
      ['delete', 'factory', '--yes'],
    ]) {
      const result = await run(...args, '--json');
      expect(result.exitCode, result.stderr).toBe(0);
    }
    expect(calls.map(c => c.path)).toEqual([
      'POST /api/servers', 'GET /api/servers', 'GET /api/servers/factory/status',
      'POST /api/servers/factory/start', 'POST /api/servers/factory/stop',
      'POST /api/servers/factory/restart', 'DELETE /api/servers/factory',
    ]);
    expect(calls[0]?.body).toMatchObject({ name: 'factory', type: 'PAPER', version: '1.21.1', autoStart: false });
    expect(readdirSync(root)).toEqual([]);
  });

  it('handles settings, hostnames, RCON and log streams via the API', async () => {
    expect((await run('config', 'factory', 'MAX_PLAYERS', '42')).exitCode).toBe(0);
    expect((await run('hostnames', 'factory', 'set', 'play.test')).exitCode).toBe(0);
    expect((await run('exec', 'factory', '--', 'say', 'hello')).stdout).toContain('Done');
    expect((await run('rcon', 'factory', 'list')).stdout).toContain('Done');
    expect((await run('logs', 'factory', '-n', '5')).stdout).toContain('ready');
    const stream = await run('logs', 'factory', '-f');
    expect(stream.stdout).toContain('live');
    expect(stream.exitCode, stream.stderr).toBe(0);
    expect(calls.slice(0, 4)).toEqual([
      { path: 'PATCH /api/servers/factory/config', body: { maxPlayers: 42 } },
      { path: 'PUT /api/servers/factory/hostnames', body: { customHostnames: ['play.test'] } },
      { path: 'POST /api/servers/factory/exec', body: { command: 'say hello' } },
      { path: 'POST /api/servers/factory/exec', body: { command: 'list' } },
    ]);
    expect(calls[4]?.path).toContain('GET /api/servers/factory/logs?lines=5');
    expect(readdirSync(root)).toEqual([]);
  });

  it('inspects first and requires explicit approval to copy data from a staged source', async () => {
    worlds = true;
    const args = ['migrate', 'cluster', 'map', '--source-server', 'factory', '--source-claim', 'staged', '--id', 'batch1'];
    expect((await run(...args)).exitCode).toBe(0);
    expect((await run(...args, '--apply')).exitCode).toBe(1);
    expect((await run(...args, '--apply', '--yes')).exitCode).toBe(0);
    expect((await run('world', 'list')).exitCode).toBe(0);
    expect((await run('world', 'assign', 'map', 'factory')).exitCode).toBe(0);
    expect(calls[0]).toMatchObject({ path: 'POST /api/worlds/jobs', body: { action: 'inspect', world: 'map', sourceClaim: 'staged' } });
    expect(calls[1]).toMatchObject({ path: 'POST /api/worlds/jobs', body: { action: 'migrate', confirm: true } });
    expect(calls[2]?.path).toBe('GET /api/worlds');
    expect(calls[3]?.path).toBe('POST /api/worlds/map/assign');
    expect(readdirSync(root)).toEqual([]);
  }, 30000);

  it('blocks unsupported or destructive operations without local state or mutation', async () => {
    enabled = false;
    for (const args of [
      ['start', 'factory'], ['delete', 'factory', '--delete-world', '--yes'],
      ['console', 'service', 'status'], ['console', 'unknown', 'arg'], ['router', 'start'], ['world', 'list'],
      ['tailscale', 'status'], ['up'], ['init', '--skip-validation'],
    ]) {
      const result = await run(...args, '--json');
      expect(result.exitCode, args.join(' ')).toBe(1);
      expect(result.stderr + result.stdout).toMatch(/unsupported|unavailable|not supported/i);
    }
    expect(calls).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
  });

  it('routes offline world jobs with explicit restore approval and stable operation IDs', async () => {
    worlds = true;
    const restore = ['backup', 'restore', 'b1', '--world', 'map1', '--id', 'r1'];
    expect((await run(...restore)).exitCode).toBe(1);
    expect((await run('backup', 'push', '--world', 'map1', '--id', 'b1', '--stop')).exitCode).toBe(0);
    expect((await run(...restore, '--yes')).exitCode).toBe(0);
    expect((await run('world', 'map', 'map1', '--id', 'm1', '--retry')).exitCode).toBe(0);
    expect((await run('world', 'jobs')).exitCode).toBe(0);
    expect((await run('backup', 'history')).exitCode).toBe(0);
    expect(calls.map(c => c.path)).toEqual([...Array(3).fill('POST /api/worlds/jobs'), 'GET /api/worlds/jobs/history', 'GET /api/backup/history']);
    expect(calls[0]?.body).toEqual({ action: 'backup', world: 'map1', id: 'b1', stop: true });
    expect(calls[1]?.body).toEqual({ action: 'restore', world: 'map1', id: 'r1', confirm: true, backupId: 'b1' });
    expect(calls[2]?.body).toEqual({ action: 'map', world: 'map1', id: 'm1', retry: true });
    expect(readdirSync(root)).toEqual([]);
  }, 30000);
});
