/**
 * Tailscale setup/start/stop use cases (#898) on a temporary mcctl root with
 * the real files adapter, a fake agent and fake spec repository / runtime.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SetupTailscaleUseCase,
  StartTailscaleUseCase,
  StopTailscaleUseCase,
  tailscaleProxyState,
  TailscaleError,
  type TailscaleDeps,
} from '../src/application/use-cases/TailscaleUseCases.js';
import type { ITailscaleAgentPort, RouterProxyEnv, TailscaleStatus } from '../src/application/ports/outbound/ITailscaleAgentPort.js';
import type { IServerSpecRepository } from '../src/application/ports/outbound/IServerSpecRepository.js';
import {
  RuntimeQueryTimeoutError,
  RuntimeUnavailableError,
  type WorkloadState,
} from '../src/application/ports/outbound/IContainerRuntimePort.js';
import type { ServerSpecDocument } from '../src/domain/server-spec/ServerSpecDocument.js';
import { TailscaleFilesAdapter } from '../src/infrastructure/adapters/TailscaleFilesAdapter.js';
import { Paths } from '../src/utils/index.js';

const KEY = 'tskey-auth-k123-abcdef';
const ROUTER_ENV = '    environment:\n      RECEIVE_PROXY_PROTOCOL: "${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}"\n      TRUSTED_PROXIES: "${ROUTER_TRUSTED_PROXIES:-}"\n';
const COMPOSE = `services:\n  router:\n    image: itzg/mc-router:1.57.2\n${ROUTER_ENV}`;
/** An install from before #900: the router service passes no PROXY env. */
const OLD_COMPOSE = 'services:\n  router:\n    image: itzg/mc-router:1.57.2\n';
const ACCEPTING = { running: true, receive: true, trusted: ['172.28.255.254/32'] };

const RUNNING: TailscaleStatus = {
  containerStatus: 'running',
  backendState: 'Running',
  hostname: 'mcctl',
  dnsName: 'mcctl.tail1234.ts.net',
  tailnetIPv4: '100.101.102.103',
  certDomain: 'mcctl.tail1234.ts.net',
  serveConfigured: true,
  serveProxyProtocol: false,
  online: true,
};
const NOT_YET: TailscaleStatus = {
  ...RUNNING,
  backendState: 'Starting',
  dnsName: null,
  tailnetIPv4: null,
  certDomain: null,
  online: false,
};

/** Agent whose status() walks through `statuses` (the last one repeats); an Error entry is thrown. */
class FakeAgent implements ITailscaleAgentPort {
  calls: string[] = [];
  subnet: string | null = '172.28.0.0/16';
  /** Container log lines with when they were written. */
  log: Array<{ at: Date; line: string }> = [];
  logsSince: Array<Date | undefined> = [];
  logsError?: Error;
  startError?: Error;
  acquireOperation?: ITailscaleAgentPort['acquireOperation'];
  /** The live router: running without PROXY receive until recreated. */
  router: RouterProxyEnv | null = { running: true, receive: false, trusted: [] };
  constructor(public statuses: Array<TailscaleStatus | Error> = [RUNNING]) {}
  async start(options?: { registration?: { mode: string }; reuseNodeState?: boolean }) {
    this.calls.push(options?.registration ? `start ${options.registration.mode}` : options?.reuseNodeState ? 'start saved' : 'start');
    if (this.startError) throw this.startError;
  }
  async stop() {
    this.calls.push('stop');
  }
  async status() {
    this.calls.push('status');
    const next = this.statuses.length > 1 ? this.statuses.shift()! : this.statuses[0]!;
    if (next instanceof Error) throw next;
    return next;
  }
  async logs(_tail: number, since?: Date) {
    this.logsSince.push(since);
    if (this.logsError) throw this.logsError;
    return this.log.filter((l) => !since || l.at >= since).map((l) => l.line).join('\n');
  }
  async routerEnv() {
    return this.router;
  }
  async networkSubnet(network: string) {
    this.calls.push(`subnet ${network}`);
    return this.subnet;
  }
}

/** Spec repository that records every re-render write. */
function fakeSpecs(names: string[]): IServerSpecRepository & { writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    list: async () => names.map((name) => ({ name })),
    load: async (name) => ({ document: { name } as ServerSpecDocument, revision: 'r1', warnings: [] }),
    write: async (doc) => {
      writes.push(doc.name);
    },
    save: async () => undefined,
    delete: async () => ({ movedWorlds: [], deletedWorlds: [] }),
  };
}

let root: string;
let agent: FakeAgent;
let specs: ReturnType<typeof fakeSpecs>;
let states: Map<string, WorkloadState>;
let detected: string[];
let recreated: string[];
let routerRecreates: number;
let recreateFails: Set<string>;
let racedRunning: Set<string>;

const env = () => readFileSync(join(root, '.env'), 'utf-8');
const envValue = (key: string) => new TailscaleFilesAdapter(new Paths(root)).readEnv().get(key);
const mcctlJson = () => JSON.parse(readFileSync(join(root, '.mcctl.json'), 'utf-8'));

function deps(): TailscaleDeps {
  return {
    agent,
    files: new TailscaleFilesAdapter(new Paths(root)),
    specs,
    runtime: {
      listStates: async () => states,
      recreate: async (name, options) => {
        if (recreateFails.has(String(name))) return { success: false, error: 'boom' };
        // the state changed since listStates: the adapter's own check wins
        if (options?.ifNotRunning && racedRunning.has(String(name))) return { success: true, skipped: 'running' as const };
        recreated.push(String(name));
        return { success: true };
      },
    },
    recreateRouter: async () => {
      routerRecreates++;
      // compose up -d router: the container now carries the .env values
      const trusted = envValue('ROUTER_TRUSTED_PROXIES') ?? '';
      agent.router = {
        running: true,
        receive: envValue('ROUTER_RECEIVE_PROXY_PROTOCOL') === 'true',
        trusted: trusted ? [trusted] : [],
      };
    },
    detectHostIps: async () => detected,
    waitTimeoutMs: 50,
    pollIntervalMs: 0,
  };
}

const snapshot = () =>
  ['.env', 'docker-compose.yml', '.mcctl.json', 'tailscale/config/serve.json', '.gitignore'].map((f) =>
    existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf-8') : null
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcctl-tailscale-uc-'));
  writeFileSync(join(root, 'docker-compose.yml'), COMPOSE);
  writeFileSync(join(root, '.env'), '# platform\nHOST_IP=192.168.1.10\n');
  writeFileSync(join(root, '.mcctl.json'), JSON.stringify({ version: '3.1.1' }));
  agent = new FakeAgent([NOT_YET, RUNNING]);
  specs = fakeSpecs(['alpha', 'beta', 'gamma']);
  states = new Map<string, WorkloadState>([
    // running with the old labels: needs a recreate
    ['mc-alpha', { status: 'running', health: 'none', hostname: 'alpha.local,alpha.192.168.1.10.nip.io' }],
    // already recreated with the sidecar host
    ['mc-beta', { status: 'running', health: 'none', hostname: 'beta.local,beta.100.101.102.103.nip.io' }],
    // stopped: picks the labels up on its next start
    ['mc-gamma', { status: 'exited', health: 'none', hostname: '-' }],
    ['mc-router', { status: 'running', health: 'none', hostname: '-' }],
  ]);
  detected = ['10.0.0.5'];
  recreated = [];
  routerRecreates = 0;
  recreateFails = new Set();
  racedRunning = new Set();
});

describe('SetupTailscaleUseCase (#898)', () => {
  it('registers without a key, reports URL and approval, and syncs after joining', async () => {
    const authUrl = 'https://login.tailscale.com/a/local-test';
    agent.statuses = [
      { ...NOT_YET, containerStatus: 'not_found' },
      { ...NOT_YET, backendState: 'NeedsLogin', authUrl },
      { ...NOT_YET, backendState: 'NeedsMachineAuth' },
      RUNNING,
    ];
    const progress: TailscaleStatus[] = [];
    const result = await new SetupTailscaleUseCase(deps()).execute(
      { login: 'browser' },
      { onStatus: (status) => progress.push(status) },
    );

    expect(agent.calls).toContain('start browser');
    expect(envValue('TAILSCALE_AUTH_KEY')).toBeUndefined();
    expect(progress.map(({ backendState, authUrl }) => [backendState, authUrl])).toEqual([
      ['NeedsLogin', authUrl],
      ['NeedsMachineAuth', undefined],
    ]);
    expect(result.consoleUrl).toBe('https://mcctl.tail1234.ts.net');
    expect(mcctlJson().tailscaleEnabled).toBe(true);

    await new StartTailscaleUseCase(deps()).execute();
    expect(agent.calls).toContain('start saved');
  });

  it('stops a new unauthenticated sidecar on cancellation without marking it configured', async () => {
    const signal = new AbortController();
    agent.statuses = [
      { ...NOT_YET, containerStatus: 'not_found' },
      { ...NOT_YET, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/cancel-test' },
    ];
    await expect(new SetupTailscaleUseCase(deps()).execute(
      { login: 'browser' },
      { signal: signal.signal, onStatus: () => signal.abort() },
    )).rejects.toMatchObject({ code: 'login_cancelled' });
    expect(agent.calls).toContain('stop');
    expect(mcctlJson().tailscaleEnabled).toBeUndefined();
  });

  it('restores a stopped sidecar on cancellation without deleting its saved identity', async () => {
    const stateFile = join(root, 'tailscale', 'state', 'tailscaled.state');
    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true });
    writeFileSync(stateFile, 'saved-node-identity');
    agent.statuses = [
      { ...NOT_YET, containerStatus: 'exited' },
      { ...NOT_YET, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/cancel-stopped-test' },
    ];
    const controller = new AbortController();

    await expect(new SetupTailscaleUseCase(deps()).execute(
      { login: 'browser' },
      { signal: controller.signal, onStatus: () => controller.abort() },
    )).rejects.toMatchObject({ code: 'login_cancelled' });
    expect(agent.calls).toContain('stop');
    expect(readFileSync(stateFile, 'utf8')).toBe('saved-node-identity');
  });

  it('retains existing console and routing settings when an enrollment is cancelled', async () => {
    writeFileSync(join(root, '.env'), [
      'TAILSCALE_AUTH_KEY=tskey-auth-saved',
      'TAILSCALE_HOSTNAME=original',
      'TAILSCALE_CONSOLE_URL=https://original.tail1234.ts.net',
      'HOST_IPS=192.168.1.10,100.101.102.103',
      'ROUTER_RECEIVE_PROXY_PROTOCOL=true',
      'ROUTER_TRUSTED_PROXIES=172.28.255.254/32',
    ].join('\n'));
    const prior = env();
    const controller = new AbortController();
    agent.statuses = [{ ...NOT_YET, backendState: 'NeedsLogin' }];

    await expect(new SetupTailscaleUseCase(deps()).execute(
      { login: 'browser', hostname: 'candidate', proxyProtocol: false },
      { signal: controller.signal, onStatus: () => controller.abort() },
    )).rejects.toMatchObject({ code: 'login_cancelled' });
    expect(env()).toBe(prior);
  });

  it('refuses to stop the sidecar when another process has reserved registration', async () => {
    agent.acquireOperation = async () => null;
    await expect(new StopTailscaleUseCase({ agent }).execute()).rejects.toMatchObject({ code: 'busy' });
    expect(agent.calls).not.toContain('stop');
  });

  it('rejects a pasted key combined with browser login before touching the platform', async () => {
    const before = snapshot();
    await expect(new SetupTailscaleUseCase(deps()).execute({
      login: 'browser',
      authKey: KEY,
    })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(snapshot()).toEqual(before);
  });

  it('writes the config, starts the sidecar, waits for Running and syncs', async () => {
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });

    expect(envValue('TAILSCALE_AUTH_KEY')).toBe(KEY);
    expect(envValue('TAILSCALE_HOSTNAME')).toBe('mcctl');
    expect(envValue('TAILSCALE_IPV4')).toBe('172.28.255.254');
    expect(envValue('TAILSCALE_CONSOLE_URL')).toBe('https://mcctl.tail1234.ts.net');
    // seeded from HOST_IP, which HOST_IPS would otherwise shadow
    expect(envValue('HOST_IPS')).toBe('192.168.1.10,100.101.102.103');
    expect(env()).toContain('# platform\nHOST_IP=192.168.1.10\n');
    expect(envValue('ROUTER_RECEIVE_PROXY_PROTOCOL')).toBe('true');
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBe('172.28.255.254/32');

    expect(readFileSync(join(root, 'docker-compose.yml'), 'utf-8')).toContain('container_name: mcctl-tailscale');
    expect(existsSync(join(root, 'tailscale', 'config', 'serve.json'))).toBe(true);
    expect(mcctlJson()).toEqual({ version: '3.1.1', tailscaleEnabled: true, tailscaleNodeIp: '100.101.102.103' });

    expect(agent.calls).toEqual(['subnet minecraft-net', 'start', 'status', 'status']);
    expect(specs.writes).toEqual(['alpha', 'beta', 'gamma']);
    expect(result).toMatchObject({
      composeService: 'added',
      fixedIPv4: '172.28.255.254',
      // serve.json waits for the router: PROXY is wanted, not rendered
      proxyProtocol: false,
      proxyProtocolPending: true,
      routerRecreateNeeded: true,
      routerRecreated: false,
      recreated: ['gamma'],
      consoleUrl: 'https://mcctl.tail1234.ts.net',
      hostIps: ['192.168.1.10', '100.101.102.103'],
      rerendered: ['alpha', 'beta', 'gamma'],
      failed: [],
      recreateNeeded: ['alpha'],
      warnings: [],
    });
    expect(result.status).toEqual(RUNNING);
  });

  it('is idempotent: a second run changes no file', async () => {
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, hostname: 'mc-home' });
    const first = snapshot();
    agent.statuses = [RUNNING];
    const again = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, hostname: 'mc-home' });
    expect(snapshot()).toEqual(first);
    expect(again.composeService).toBe('present');
    expect(again.hostIps).toEqual(['192.168.1.10', '100.101.102.103']);
  });

  it('validates the key and hostname before writing anything', async () => {
    const before = snapshot();
    for (const input of [{ authKey: 'nope' }, { authKey: KEY, hostname: 'Bad_Name' }, {}]) {
      const error = await new SetupTailscaleUseCase(deps()).execute(input).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TailscaleError);
      expect((error as TailscaleError).code).toBe('invalid_input');
    }
    expect(snapshot()).toEqual(before);
    expect(existsSync(join(root, 'tailscale'))).toBe(false);
    expect(agent.calls).toEqual([]);
  });

  it('runs without a key once the state dir holds a node identity, keeping the stored key', async () => {
    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true });
    writeFileSync(join(root, 'tailscale', 'state', 'tailscaled.state'), '{}');
    writeFileSync(join(root, '.env'), `HOST_IP=192.168.1.10\nTAILSCALE_AUTH_KEY=${KEY}\n`);
    await new SetupTailscaleUseCase(deps()).execute({});
    expect(envValue('TAILSCALE_AUTH_KEY')).toBe(KEY);
  });

  it('without a subnet on minecraft-net: no fixed address, no PROXY, and says why', async () => {
    agent.subnet = null;
    writeFileSync(join(root, '.env'), 'HOST_IP=192.168.1.10\nMINECRAFT_NETWORK=mc-net\n');
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, proxyProtocol: true });
    expect(agent.calls[0]).toBe('subnet mc-net');
    expect(result.fixedIPv4).toBeNull();
    expect(result.proxyProtocol).toBe(false);
    expect(result.warnings).toEqual([expect.stringContaining('PROXY')]);
    expect(envValue('TAILSCALE_IPV4')).toBeUndefined();
    expect(readFileSync(join(root, 'docker-compose.yml'), 'utf-8')).not.toContain('ipv4_address');
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('renders ProxyProtocol when the running router already accepts the sidecar address', async () => {
    agent.router = ACCEPTING;
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result).toMatchObject({ proxyProtocol: true, proxyProtocolPending: false, routerRecreateNeeded: false });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('"ProxyProtocol": 2');
  });

  it('a bare trusted address (no /32) counts too', async () => {
    agent.router = { ...ACCEPTING, trusted: ['172.28.255.254'] };
    expect((await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY })).proxyProtocol).toBe(true);
  });

  it('no ProxyProtocol while the router would reject it: receive off, a subnet only, stopped or missing', async () => {
    for (const router of [
      { running: true, receive: false, trusted: ['172.28.255.254/32'] },
      { running: true, receive: true, trusted: ['172.28.0.0/16'] },
      { running: false, receive: true, trusted: ['172.28.255.254/32'] },
      null,
    ]) {
      agent.router = router;
      agent.statuses = [RUNNING];
      const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
      expect(result).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
      expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
    }
  });

  it('a stopped or missing router needs no recreate (nothing to drop, it reads .env when it starts)', async () => {
    for (const router of [{ running: false, receive: false, trusted: [] }, null]) {
      agent.router = router;
      agent.statuses = [RUNNING];
      expect((await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, recreateRouter: true })).routerRecreateNeeded).toBe(false);
    }
    expect(routerRecreates).toBe(0);
  });

  it('every later run reports routerRecreateNeeded from the live router, not from .env changes', async () => {
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    agent.statuses = [RUNNING];
    const again = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(again).toMatchObject({ routerRecreateNeeded: true, proxyProtocolPending: true });
  });

  it('a compose router without the PROXY entries: no PROXY, .env keys kept, says to run mcctl upgrade', async () => {
    writeFileSync(join(root, 'docker-compose.yml'), OLD_COMPOSE);
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, recreateRouter: true });
    expect(result).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true, routerRecreateNeeded: false, routerRecreated: false });
    expect(result.warnings).toEqual([expect.stringMatching(/mcctl upgrade.*mcctl tailscale start/)]);
    expect(envValue('ROUTER_RECEIVE_PROXY_PROTOCOL')).toBe('true');
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBe('172.28.255.254/32');
    expect(routerRecreates).toBe(0);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('proxyProtocol false: no ProxyProtocol, no router keys, nothing to recreate', async () => {
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, proxyProtocol: false });
    expect(result).toMatchObject({ proxyProtocol: false, proxyProtocolPending: false, routerRecreateNeeded: false, routerRecreated: false });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
    expect(envValue('ROUTER_RECEIVE_PROXY_PROTOCOL')).toBeUndefined();
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBeUndefined();
  });

  it('turning PROXY off after it was on drops ProxyProtocol first, switches the keys off and asks for a recreate', async () => {
    agent.router = ACCEPTING;
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('ProxyProtocol');
    agent.statuses = [RUNNING];
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, proxyProtocol: false });
    expect(envValue('ROUTER_RECEIVE_PROXY_PROTOCOL')).toBe('false');
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBe('');
    expect(result.routerRecreateNeeded).toBe(true);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('never trusts a subnet: refuses receive without a fixed address', async () => {
    agent.subnet = null;
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result).toMatchObject({ proxyProtocol: false, routerRecreateNeeded: false });
    expect(envValue('ROUTER_RECEIVE_PROXY_PROTOCOL')).toBeUndefined();
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBeUndefined();
  });

  it('recreateRouter: recreates the router once when its env changed, not when unchanged', async () => {
    const first = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, recreateRouter: true });
    // the same run renders PROXY once the recreated router accepts the sidecar
    expect(first).toMatchObject({ routerRecreateNeeded: true, routerRecreated: true, proxyProtocol: true, proxyProtocolPending: false });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('"ProxyProtocol": 2');
    expect(routerRecreates).toBe(1);
    agent.statuses = [RUNNING];
    const again = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, recreateRouter: true });
    expect(again).toMatchObject({ routerRecreateNeeded: false, routerRecreated: false });
    expect(routerRecreates).toBe(1);
  });

  it('without recreateRouter the router is left alone', async () => {
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(routerRecreates).toBe(0);
  });

  it('a failed router recreate is a warning, not an error', async () => {
    const result = await new SetupTailscaleUseCase({
      ...deps(),
      recreateRouter: async () => {
        throw new Error('compose failed');
      },
    }).execute({ authKey: KEY, recreateRouter: true });
    expect(result).toMatchObject({ routerRecreateNeeded: true, routerRecreated: false, proxyProtocol: false, proxyProtocolPending: true });
    expect(result.warnings).toEqual([expect.stringContaining('compose failed')]);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('recreates only the servers that are not running; running ones stay listed', async () => {
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(recreated).toEqual(['gamma']);
    expect(result.recreated).toEqual(['gamma']);
    expect(result.recreateNeeded).toEqual(['alpha']);
  });

  it('a server that started since the snapshot is skipped by the runtime and listed as recreateNeeded, not recreated', async () => {
    racedRunning.add('gamma');
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result.recreated).toEqual([]);
    expect(result.recreateNeeded).toEqual(['alpha', 'gamma']);
  });

  it('a failed server recreate is a warning and not reported as recreated', async () => {
    recreateFails.add('gamma');
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result.recreated).toEqual([]);
    expect(result.warnings).toEqual([expect.stringMatching(/gamma.*boom/)]);
  });

  it('does not recreate a server that already has the sidecar host, or one with no container', async () => {
    states.set('mc-gamma', { status: 'exited', health: 'none', hostname: 'gamma.100.101.102.103.nip.io' });
    states.delete('mc-beta');
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result.recreated).toEqual([]);
  });

  it('no PROXY when the existing compose service lacks the fixed address, and says to re-add it', async () => {
    agent.subnet = null;
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    const compose = readFileSync(join(root, 'docker-compose.yml'), 'utf-8');
    agent.subnet = '172.28.0.0/16';
    agent.statuses = [RUNNING];
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, proxyProtocol: true });
    expect(result).toMatchObject({ composeService: 'present', fixedIPv4: null, proxyProtocol: false });
    expect(result.warnings).toEqual([expect.stringMatching(/no fixed address.*re-add/)]);
    expect(readFileSync(join(root, 'docker-compose.yml'), 'utf-8')).toBe(compose);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('refuses a compose it cannot patch, before writing .env', async () => {
    writeFileSync(join(root, 'docker-compose.yml'), 'services: { router: { image: x } }\n');
    const before = snapshot();
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('compose_refused');
    expect(snapshot()).toEqual(before);
    expect(agent.calls).not.toContain('start');
  });

  it("is 'not_initialized' without a docker-compose.yml", async () => {
    const bare = mkdtempSync(join(tmpdir(), 'mcctl-tailscale-bare-'));
    const failed = await new SetupTailscaleUseCase({ ...deps(), files: new TailscaleFilesAdapter(new Paths(bare)) })
      .execute({ authKey: KEY })
      .catch((e: unknown) => e);
    expect((failed as TailscaleError).code).toBe('not_initialized');
    expect(existsSync(join(bare, 'tailscale'))).toBe(false);
  });

  it('pins auto-detected host addresses when HOST_IPS and HOST_IP are unset, with a warning', async () => {
    writeFileSync(join(root, '.env'), '');
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(envValue('HOST_IPS')).toBe('10.0.0.5,100.101.102.103');
    expect(result.warnings).toEqual([expect.stringContaining('10.0.0.5')]);
  });

  it('leaves HOST_IPS alone when no host address is known, rather than routing by the sidecar alone', async () => {
    writeFileSync(join(root, '.env'), '');
    detected = [];
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(envValue('HOST_IPS')).toBeUndefined();
    expect(envValue('TAILSCALE_CONSOLE_URL')).toBe('https://mcctl.tail1234.ts.net');
    expect(result.warnings).toEqual([expect.stringMatching(/not added.*HOST_IPS/)]);
    expect(result.hostIps).toEqual([]);
    expect(specs.writes).toEqual([]);
    expect(result.recreateNeeded).toEqual([]);
  });

  it('warns when HTTPS certificates are disabled in the tailnet', async () => {
    agent.statuses = [{ ...RUNNING, certDomain: null }];
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result.warnings).toEqual([expect.stringContaining('HTTPS')]);
  });

  it('a start failure is start_failed with the runtime output', async () => {
    agent.startError = new Error('pull access denied');
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('start_failed');
    expect((error as Error).message).toContain('pull access denied');
  });

  it('an invalid or expired key is auth_key_invalid', async () => {
    agent.statuses = [{ ...NOT_YET, containerStatus: 'restarting', backendState: null }];
    agent.log = [{ at: new Date(Date.now() + 60_000), line: 'backend error: invalid key: API key does not exist' }];
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('auth_key_invalid');
  });

  it('reads only the logs of this start, and only the auth key error counts', async () => {
    agent.statuses = [{ ...NOT_YET, backendState: 'NeedsLogin' }];
    const before = Date.now();
    agent.log = [
      // an earlier run with an old key
      { at: new Date(before - 3_600_000), line: 'backend error: invalid key: API key does not exist' },
      // this run: unrelated wording that the old match took for a key error
      { at: new Date(before + 60_000), line: 'netcheck: certificate expired; peer does not exist' },
    ];
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('login_timeout');
    expect(agent.logsSince).toHaveLength(1);
    expect(agent.logsSince[0]!.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  });

  it('keeps polling through runtime timeouts and outages while the sidecar starts', async () => {
    agent.statuses = [new RuntimeQueryTimeoutError('docker ps timed out'), new RuntimeUnavailableError('restarting'), RUNNING];
    const result = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY });
    expect(result.status).toEqual(RUNNING);
  });

  it('a runtime that never answers ends in login_timeout, or auth_key_required without a key', async () => {
    agent.statuses = [new RuntimeUnavailableError('Cannot connect to the Docker daemon')];
    agent.logsError = new RuntimeUnavailableError('Cannot connect to the Docker daemon');
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('login_timeout');

    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true });
    writeFileSync(join(root, 'tailscale', 'state', 'tailscaled.state'), '{}');
    writeFileSync(join(root, '.env'), 'HOST_IP=192.168.1.10\n');
    const keyless = await new SetupTailscaleUseCase(deps()).execute({}).catch((e: unknown) => e);
    expect((keyless as TailscaleError).code).toBe('auth_key_required');
  });

  it('other status errors still propagate', async () => {
    agent.statuses = [new TypeError('bug')];
    await expect(new SetupTailscaleUseCase(deps()).execute({ authKey: KEY })).rejects.toBeInstanceOf(TypeError);
  });

  it('a login timeout without a key says a key is needed', async () => {
    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true });
    writeFileSync(join(root, 'tailscale', 'state', 'tailscaled.state'), '{}');
    agent.statuses = [{ ...NOT_YET, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/x' }];
    const error = await new SetupTailscaleUseCase(deps()).execute({}).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('auth_key_required');
  });

  it('a login timeout with a key reports the state and the auth URL', async () => {
    agent.statuses = [{ ...NOT_YET, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/x' }];
    const error = await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY }).catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('login_timeout');
    expect((error as TailscaleError).authUrl).toBe('https://login.tailscale.com/a/x');
    expect((error as Error).message).not.toContain('https://login.tailscale.com/a/x');
  });
});

describe('StartTailscaleUseCase / StopTailscaleUseCase (#898)', () => {
  beforeEach(async () => {
    await new SetupTailscaleUseCase(deps()).execute({ authKey: KEY, recreateRouter: true });
    routerRecreates = 0;
    agent.calls = [];
  });

  it('start replaces a changed sidecar IP in HOST_IPS instead of adding a second one', async () => {
    agent.statuses = [{ ...RUNNING, tailnetIPv4: '100.90.1.2' }];
    const result = await new StartTailscaleUseCase(deps()).execute();
    expect(envValue('HOST_IPS')).toBe('192.168.1.10,100.90.1.2');
    expect(mcctlJson().tailscaleNodeIp).toBe('100.90.1.2');
    expect(result.recreateNeeded).toEqual(['alpha', 'beta']);
    expect(result.recreated).toEqual(['gamma']);
    expect(agent.calls).toEqual(['start', 'status']);
  });

  it('start rewrites the trusted proxy when the fixed address changed, and asks for a router recreate', async () => {
    writeFileSync(join(root, '.env'), env().replace('TAILSCALE_IPV4=172.28.255.254', 'TAILSCALE_IPV4=172.28.255.253'));
    agent.statuses = [RUNNING];
    const result = await new StartTailscaleUseCase(deps()).execute();
    expect(envValue('ROUTER_TRUSTED_PROXIES')).toBe('172.28.255.253/32');
    // the live router still trusts the old address: serve.json stops sending PROXY until it is recreated
    expect(result).toMatchObject({ routerRecreateNeeded: true, routerRecreated: false, proxyProtocol: false, proxyProtocolPending: true });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
    agent.statuses = [RUNNING];
    expect((await new StartTailscaleUseCase(deps()).execute()).routerRecreateNeeded).toBe(true);
    agent.statuses = [RUNNING];
    const fixed = await new StartTailscaleUseCase(deps()).execute({ recreateRouter: true });
    expect(fixed).toMatchObject({ routerRecreateNeeded: true, routerRecreated: true, proxyProtocol: true, proxyProtocolPending: false });
    expect(routerRecreates).toBe(1);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('"ProxyProtocol": 2');
  });

  it('start renders PROXY once the router was recreated by hand after setup', async () => {
    agent.router = { running: true, receive: false, trusted: [] };
    agent.statuses = [RUNNING];
    expect(await new StartTailscaleUseCase(deps()).execute()).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
    agent.router = ACCEPTING;
    agent.statuses = [RUNNING];
    expect(await new StartTailscaleUseCase(deps()).execute()).toMatchObject({ proxyProtocol: true, proxyProtocolPending: false, routerRecreateNeeded: false });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('"ProxyProtocol": 2');
  });

  it('start leaves the router keys alone when PROXY receive is off', async () => {
    writeFileSync(join(root, '.env'), env().replace('ROUTER_RECEIVE_PROXY_PROTOCOL=true', 'ROUTER_RECEIVE_PROXY_PROTOCOL=false'));
    const before = env();
    agent.statuses = [RUNNING];
    const result = await new StartTailscaleUseCase(deps()).execute();
    expect(env()).toBe(before);
    // the live router still receives PROXY: switching it off needs a recreate, and serve.json drops PROXY first
    expect(result).toMatchObject({ routerRecreateNeeded: true, proxyProtocol: false, proxyProtocolPending: false });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');
  });

  it('start with nothing changed writes nothing', async () => {
    const before = snapshot();
    agent.statuses = [RUNNING];
    await new StartTailscaleUseCase(deps()).execute();
    expect(snapshot()).toEqual(before);
  });

  it("start before setup is 'not_set_up'", async () => {
    writeFileSync(join(root, '.mcctl.json'), '{}');
    const error = await new StartTailscaleUseCase(deps()).execute().catch((e: unknown) => e);
    expect((error as TailscaleError).code).toBe('not_set_up');
    expect(agent.calls).toEqual([]);
  });

  it('stop stops the sidecar', async () => {
    await new StopTailscaleUseCase(deps()).execute();
    expect(agent.calls).toEqual(['stop']);
  });
});

describe('tailscaleProxyState (#942)', () => {
  const IP = '172.28.255.254';
  const SENDING = { serveProxyProtocol: true };
  const setEnv = (receive: string | null, ip: string | null = IP) =>
    writeFileSync(
      join(root, '.env'),
      ['HOST_IP=192.168.1.10', ip ? `TAILSCALE_IPV4=${ip}` : '', receive ? `ROUTER_RECEIVE_PROXY_PROTOCOL=${receive}` : '']
        .filter(Boolean)
        .join('\n') + '\n'
    );

  it('is on while the running router receives PROXY and trusts the sidecar', async () => {
    setEnv('true');
    agent.router = { running: true, receive: true, trusted: [`${IP}/32`] };
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: true, proxyProtocolPending: false });
  });

  it('is pending while serve does not send PROXY yet, even when the router accepts', async () => {
    setEnv('true');
    agent.router = { running: true, receive: true, trusted: [`${IP}/32`] };
    expect(await tailscaleProxyState(deps(), { serveProxyProtocol: false })).toEqual({
      proxyProtocol: false,
      proxyProtocolPending: true,
    });
  });

  it('is pending when the router is not found', async () => {
    setEnv('true');
    agent.router = null;
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: false, proxyProtocolPending: true });
  });

  it('is pending when the router does not receive PROXY', async () => {
    setEnv('true');
    agent.router = { running: true, receive: false, trusted: [`${IP}/32`] };
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: false, proxyProtocolPending: true });
  });

  it('is pending when the router trusts another address', async () => {
    setEnv('true');
    agent.router = { running: true, receive: true, trusted: ['10.0.0.1/32'] };
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: false, proxyProtocolPending: true });
  });

  it('is off and not pending when .env does not want PROXY', async () => {
    setEnv('false');
    agent.router = { running: true, receive: true, trusted: [`${IP}/32`] };
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: false, proxyProtocolPending: false });
  });

  it('is off and not pending without TAILSCALE_IPV4', async () => {
    setEnv('true', null);
    agent.router = { running: true, receive: true, trusted: [`${IP}/32`] };
    expect(await tailscaleProxyState(deps(), SENDING)).toEqual({ proxyProtocol: false, proxyProtocolPending: false });
  });
});
