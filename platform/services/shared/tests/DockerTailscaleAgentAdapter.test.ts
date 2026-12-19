/**
 * DockerTailscaleAgentAdapter (#898) against a fake `docker` on PATH that
 * answers from a JSON state file and records every call. Never real Docker (#756).
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DockerTailscaleAgentAdapter } from '../src/infrastructure/adapters/DockerTailscaleAgentAdapter.js';
import { RuntimeUnavailableError } from '../src/application/ports/outbound/IContainerRuntimePort.js';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'tailscale', name), 'utf-8');

const FAKE_DOCKER = (dir: string) => `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const DIR = ${JSON.stringify(dir)};
const state = JSON.parse(fs.readFileSync(path.join(DIR, 'state.json'), 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(DIR, 'calls.jsonl'), JSON.stringify({ args, cwd: process.cwd(), key: process.env.TAILSCALE_AUTH_KEY, input: args.includes('-') ? fs.readFileSync(0, 'utf8') : undefined }) + '\\n');
const fail = (m) => { process.stderr.write(m + '\\n'); process.exit(1); };
if (state.failure === 'unavailable') fail('Cannot connect to the Docker daemon at unix:///var/run/docker.sock.');
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
const find = (name) => (state.containers || []).find((c) => c.name === name);
switch (args[0]) {
  case 'ps': {
    const label = (opt('--filter') || '').replace(/^label=io\\.mcctl\\.role=/, '');
    const rows = (state.containers || []).filter((c) => c.role === label)
      .map((c) => opt('--format').replace('{{.Names}}', c.name).replace('{{.State}}', c.state));
    if (rows.length) process.stdout.write(rows.join('\\n') + '\\n');
    break;
  }
  case 'exec': {
    const c = find(args[1]);
    if (!c || c.state !== 'running') fail('Error response from daemon: container ' + args[1] + ' is not running');
    const cmd = args.slice(2).join(' ');
    if (cmd === 'tailscale status --json') state.status ? process.stdout.write(state.status) : fail('failed to connect to local tailscaled');
    else if (cmd === 'tailscale serve status --json') process.stdout.write(state.serve || '{}');
    else fail('unexpected exec ' + cmd);
    break;
  }
  case 'logs':
    if (!find(args[args.length - 1])) fail('Error: No such container: ' + args[args.length - 1]);
    process.stderr.write(state.logs || '');
    break;
  case 'inspect': {
    const c = find(args[args.length - 1]);
    if (!c) fail('Error: No such object: ' + args[args.length - 1]);
    process.stdout.write(JSON.stringify({ Image: 'itzg/mc-router', Env: c.env || [] }) + '\\n');
    break;
  }
  case 'network': {
    const net = (state.networks || {})[args[2]];
    if (net === undefined) fail('Error response from daemon: network ' + args[2] + ' not found');
    process.stdout.write(net + '\\n');
    break;
  }
  case 'compose':
    if (state.composeFail) fail(state.composeFail);
    break;
  default:
    fail('fake docker: unsupported ' + args.join(' '));
}
`;

const dir = mkdtempSync(join(tmpdir(), 'mcctl-tailscale-docker-'));
writeFileSync(join(dir, 'docker'), FAKE_DOCKER(dir));
chmodSync(join(dir, 'docker'), 0o755);
const savedPath = process.env['PATH'];
// status/logs/network queries run docker with the process environment
process.env['PATH'] = `${dir}${delimiter}${savedPath}`;
afterAll(() => {
  process.env['PATH'] = savedPath;
  rmSync(dir, { recursive: true, force: true });
});

const ROOT = mkdtempSync(join(tmpdir(), 'mcctl-tailscale-root-'));
const callerEnv = { PATH: process.env['PATH'], TAILSCALE_AUTH_KEY: 'tskey-from-caller' };
const adapter = new DockerTailscaleAgentAdapter({ root: ROOT, env: () => callerEnv });

const scenario = (state: Record<string, unknown>) => {
  writeFileSync(join(dir, 'state.json'), JSON.stringify(state));
  if (existsSync(join(dir, 'calls.jsonl'))) rmSync(join(dir, 'calls.jsonl'));
};
const calls = (): Array<{ args: string[]; cwd: string; key?: string }> =>
  readFileSync(join(dir, 'calls.jsonl'), 'utf-8').trim().split('\n').map((l) => JSON.parse(l));

const SIDECAR = { name: 'mcctl-tailscale', state: 'running', role: 'tailscale' };
const OTHERS = [
  { name: 'mc-router', state: 'running', role: 'router' },
  { name: 'tailscale', state: 'running', role: '' }, // a user's own container named tailscale: not ours
];

beforeEach(() => scenario({}));

describe('DockerTailscaleAgentAdapter.routerEnv (#900)', () => {
  const router = (state: string, env: string[]) => ({ name: 'mc-router', state, role: 'router', env });

  it('reads the running router env by its role label', async () => {
    scenario({ containers: [SIDECAR, router('running', ['RECEIVE_PROXY_PROTOCOL=true', 'TRUSTED_PROXIES=172.28.255.254/32, 10.0.0.1'])] });
    expect(await adapter.routerEnv()).toEqual({ running: true, receive: true, trusted: ['172.28.255.254/32', '10.0.0.1'] });
    expect(calls().find((c) => c.args[0] === 'ps')?.args).toContain('label=io.mcctl.role=router');
  });

  it('a router without the keys receives nothing; a stopped one is not running', async () => {
    scenario({ containers: [router('exited', ['IN_DOCKER=true'])] });
    expect(await adapter.routerEnv()).toEqual({ running: false, receive: false, trusted: [] });
  });

  it('no router container: null', async () => {
    scenario({ containers: [SIDECAR] });
    expect(await adapter.routerEnv()).toBeNull();
  });
});

describe('DockerTailscaleAgentAdapter.status (#898)', () => {
  it('running: parses tailscale status --json and the serve config', async () => {
    scenario({ containers: [...OTHERS, SIDECAR], status: fixture('status-running.json'), serve: fixture('serve-status.json') });
    expect(await adapter.status()).toEqual({
      containerStatus: 'running',
      backendState: 'Running',
      hostname: 'mcctl',
      dnsName: 'mcctl.tail1234.ts.net',
      tailnetIPv4: '100.101.102.103',
      certDomain: 'mcctl.tail1234.ts.net',
      serveConfigured: true,
      serveProxyProtocol: false,
      online: true,
    });
    // found by the role label, not by a hard-coded name
    expect(calls().find((c) => c.args[0] === 'ps')?.args).toEqual([
      'ps', '-a', '--filter', 'label=io.mcctl.role=tailscale', '--format', '{{.Names}}\t{{.State}}',
    ]);
    expect(calls().filter((c) => c.args[0] === 'exec').map((c) => c.args[1])).toEqual(['mcctl-tailscale', 'mcctl-tailscale']);
  });

  it('running: serveProxyProtocol is true while TCP 25565 sends PROXY protocol (#942)', async () => {
    const serve = JSON.stringify({ TCP: { '25565': { TCPForward: 'mc-router:25565', ProxyProtocol: 2 }, '443': { HTTPS: true } } });
    scenario({ containers: [SIDECAR], status: fixture('status-running.json'), serve });
    expect(await adapter.status()).toMatchObject({ serveConfigured: true, serveProxyProtocol: true });
  });

  it('needs-login: reports the auth URL and no tailnet identity', async () => {
    scenario({ containers: [SIDECAR], status: fixture('status-needs-login.json') });
    expect(await adapter.status()).toEqual({
      containerStatus: 'running',
      backendState: 'NeedsLogin',
      hostname: 'mcctl',
      dnsName: null,
      tailnetIPv4: null,
      certDomain: null,
      serveConfigured: false,
      serveProxyProtocol: false,
      online: false,
      authUrl: 'https://login.tailscale.com/a/1a2b3c4d5e6f',
    });
  });

  it('stopped: the container state, nothing asked inside it', async () => {
    scenario({ containers: [{ ...SIDECAR, state: 'exited' }] });
    expect(await adapter.status()).toEqual({
      containerStatus: 'exited',
      backendState: null,
      hostname: null,
      dnsName: null,
      tailnetIPv4: null,
      certDomain: null,
      serveConfigured: false,
      serveProxyProtocol: false,
      online: false,
    });
    expect(calls().some((c) => c.args[0] === 'exec')).toBe(false);
  });

  it("container missing: 'not_found'", async () => {
    scenario({ containers: OTHERS });
    expect((await adapter.status()).containerStatus).toBe('not_found');
  });

  it('running but tailscaled not answering yet: backend state unknown', async () => {
    scenario({ containers: [SIDECAR] });
    expect(await adapter.status()).toMatchObject({ containerStatus: 'running', backendState: null, online: false });
  });

  it('rejects with RuntimeUnavailableError when docker cannot be asked', async () => {
    scenario({ failure: 'unavailable' });
    await expect(adapter.status()).rejects.toBeInstanceOf(RuntimeUnavailableError);
  });
});

describe('DockerTailscaleAgentAdapter start/stop (#898)', () => {
  it("runs compose with the tailscale profile in the root, with the caller's env", async () => {
    await adapter.start();
    await adapter.stop();
    expect(calls()).toEqual([
      { args: ['compose', '--profile', 'tailscale', 'up', '-d', 'tailscale'], cwd: ROOT, key: 'tskey-from-caller' },
      { args: ['compose', '--profile', 'tailscale', 'stop', 'tailscale'], cwd: ROOT, key: 'tskey-from-caller' },
    ]);
  });

  it("recreateRouter runs compose up -d router in the root with the caller's env (#900)", async () => {
    await adapter.recreateRouter();
    expect(calls()).toEqual([
      { args: ['compose', '--profile', 'tailscale', 'up', '-d', 'router'], cwd: ROOT, key: 'tskey-from-caller' },
    ]);
    scenario({ composeFail: 'router: no such service' });
    await expect(adapter.recreateRouter()).rejects.toThrow('router: no such service');
  });

  it('rejects with the compose output on failure', async () => {
    scenario({ composeFail: 'no such service: tailscale' });
    await expect(adapter.start()).rejects.toThrow('no such service: tailscale');
    await expect(adapter.stop()).rejects.toThrow('no such service: tailscale');
  });
});

describe('DockerTailscaleAgentAdapter logs and networkSubnet (#898)', () => {
  it('logs returns the container output (tailscaled writes to stderr)', async () => {
    scenario({ containers: [SIDECAR], logs: 'boot: invalid key: API key does not exist\n' });
    expect(await adapter.logs(30)).toContain('invalid key');
    expect(calls().at(-1)?.args).toEqual(['logs', '--tail', '30', 'mcctl-tailscale']);
  });

  it('logs passes --since for the lines written since a start', async () => {
    scenario({ containers: [SIDECAR], logs: '' });
    await adapter.logs(30, new Date('2026-12-06T01:02:03.004Z'));
    expect(calls().at(-1)?.args).toEqual(['logs', '--since', '2026-12-06T01:02:03.004Z', '--tail', '30', 'mcctl-tailscale']);
  });

  it("logs is '' without a container", async () => {
    scenario({ containers: OTHERS });
    expect(await adapter.logs(30)).toBe('');
  });

  it('networkSubnet reads the IPv4 subnet from the IPAM config', async () => {
    scenario({
      networks: {
        'minecraft-net': JSON.stringify([{ Subnet: 'fd00:1::/64' }, { Subnet: '172.28.0.0/16', Gateway: '172.28.0.1' }]),
        plain: 'null',
        empty: '[]',
      },
    });
    expect(await adapter.networkSubnet('minecraft-net')).toBe('172.28.0.0/16');
    expect(calls().at(-1)?.args).toEqual(['network', 'inspect', 'minecraft-net', '--format', '{{json .IPAM.Config}}']);
    expect(await adapter.networkSubnet('plain')).toBeNull();
    expect(await adapter.networkSubnet('empty')).toBeNull();
  });

  it('networkSubnet rejects when the network cannot be inspected', async () => {
    await expect(adapter.networkSubnet('missing')).rejects.toBeInstanceOf(RuntimeUnavailableError);
  });
});


it('starts browser registration without forwarding a stored auth key to the container', async () => {
  await adapter.start({ registration: { mode: 'browser' } });
  const call = calls().at(-1)! as { input?: string; args: string[] };
  expect(call.args).toContain('-');
  expect(JSON.parse(call.input!).services.tailscale.environment).toMatchObject({
    TS_AUTHKEY: '',
    TS_AUTH_ONCE: 'true',
    TS_BOOT_TIMEOUT: '10m',
  });
});


it('removes the one-use OAuth token and retains the mounted directory for Docker restarts', async () => {
  mkdirSync(join(ROOT, 'tailscale'), { recursive: true });
  const credentialDirectory = join(ROOT, 'tailscale', '.mcctl-oauth-registration');
  await adapter.start({ registration: { mode: 'oauth', token: 'synthetic-oauth-token' } });
  expect(readFileSync(join(credentialDirectory, 'auth-key'), 'utf8')).toBe('synthetic-oauth-token');

  await adapter.discardRegistrationToken();

  expect(existsSync(join(credentialDirectory, 'auth-key'))).toBe(false);
  expect(existsSync(credentialDirectory)).toBe(true);
  await adapter.start({ registration: { mode: 'oauth', token: 'synthetic-retry-token' } });
  expect(readFileSync(join(credentialDirectory, 'auth-key'), 'utf8')).toBe('synthetic-retry-token');
  await adapter.discardRegistrationToken();
});

it('resumes a registered node with only its persisted state', async () => {
  await adapter.start({ reuseNodeState: true });
  const call = calls().at(-1)! as { input?: string };
  expect(call.input).toBeDefined();
  expect(JSON.parse(call.input!).services.tailscale).toMatchObject({
    environment: { TS_AUTH_ONCE: 'true', TS_AUTHKEY: '' },
    restart: 'unless-stopped',
  });
});
