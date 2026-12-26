import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runtimeCapabilities } from '@minecraft-docker/shared';
import { runCli } from './helpers.js';

describe('mcctl mcp', () => {
  let http: Server, url: string, home: string;
  const keys: unknown[] = [];

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'mcp-home-'));
    http = createServer((req, res) => {
      keys.push(req.headers['x-api-key']);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/api/capabilities' ? runtimeCapabilities('docker-compose') : []));
    }).listen(0, '127.0.0.1');
    await once(http, 'listening');
    url = 'http://127.0.0.1:' + (http.address() as { port: number }).port;
  });

  afterAll(() => {
    http.close();
    rmSync(home, { recursive: true, force: true });
  });

  it.each([['docker-compose', []], ['docker-compose', ['--allow-destructive']], ['kubernetes', []]])('writes only JSON-RPC to stdout (%s %j)', async (runtime, flags) => {
    const child = spawn('node', [join(__dirname, '../../dist/index.js'), 'mcp', ...flags], {
      env: { PATH: process.env.PATH, HOME: home, MCCTL_RUNTIME: runtime, MCCTL_API_URL: url, MCCTL_API_KEY: 'fixture-key' },
    });
    let stdout = '';
    const answered = new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (data) => {
        stdout += data;
        if (stdout.includes('"id":3') && stdout.endsWith('\n')) resolve();
      });
      child.on('exit', (code) => reject(new Error('exited ' + code)));
    });
    for (const message of [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name: 'get_overview', arguments: {} } },
    ]) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');

    await answered;
    const closed = once(child, 'close');
    child.stdin.end();
    await closed;
    const lines = stdout.trimEnd().split('\n').map((line) => JSON.parse(line));
    expect(lines.map((line) => [line.jsonrpc, line.id])).toEqual([['2.0', 1], ['2.0', 2], ['2.0', 3]]);
    const names = lines[1].result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain('get_overview');
    expect(names.includes('delete_server')).toBe(flags.length > 0);
  });

  it.each([['--allow-destructive=yes'], ['--allow-destructive', 'false'], ['--allow-destructive', '--', 'false'], ['serve']])('refuses arguments: %s %s %s (#1117)', async (...args) => {
    const result = await runCli(['mcp', ...args.filter(Boolean)], { env: { MCCTL_API_URL: url, MCCTL_API_KEY: 'k', HOME: home } });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('--allow-destructive takes no value');
  });

  it.each([
    ['a non-loopback http URL', { MCCTL_API_URL: 'http://mc.example.com', MCCTL_API_KEY: 'k' }, 'HTTPS'],
    ['a missing key', { MCCTL_API_URL: 'https://mc.example.com', MCCTL_API_KEY: '' }, 'mcctl mcp requires MCCTL_API_KEY'],
    ['a missing URL', { MCCTL_API_URL: '', MCCTL_API_KEY: 'k' }, 'mcctl mcp requires a valid MCCTL_API_URL'],
  ])('refuses to start with %s', async (_, env, message) => {
    const result = await runCli(['mcp'], { env: { ...env, HOME: home } });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(message);
  });

  it('connects to the local installation without MCCTL_API_URL and MCCTL_API_KEY (#1133)', async () => {
    const root = join(home, 'platform');
    mkdirSync(root);
    writeFileSync(join(root, 'ecosystem.config.cjs'),
      `module.exports = { apps: [{\n  name: 'mcctl-api',\n  env: {\n    PORT: ${new URL(url).port},\n    AUTH_API_KEY: 'local-key',\n  },\n}] };\n`);
    keys.length = 0;
    const child = spawn('node', [join(__dirname, '../../dist/index.js'), 'mcp'], {
      env: { PATH: process.env.PATH, HOME: home, MCCTL_ROOT: root },
    });
    const answered = new Promise<void>((resolve, reject) => {
      child.stdout.on('data', () => resolve());
      child.on('exit', (code) => reject(new Error('exited ' + code)));
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    await answered;
    const closed = once(child, 'close');
    child.stdin.end();
    await closed;
    expect(keys).toEqual(['local-key']);
  });
});
