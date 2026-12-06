import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as prompts from '@clack/prompts';
import { TailscaleError, type TailscaleStatus } from '@minecraft-docker/shared';
import { tailscaleCommand, tailscaleDeps, runTailscaleSetup } from '../../../src/commands/tailscale.js';
import { useTerminalInput } from '../../terminal-input.js';

vi.mock('@clack/prompts');

const RUNNING: TailscaleStatus = {
  containerStatus: 'running',
  backendState: 'Running',
  hostname: 'mcctl',
  dnsName: 'mcctl.tail1.ts.net',
  tailnetIPv4: '100.64.0.5',
  certDomain: 'mcctl.tail1.ts.net',
  serveConfigured: true,
  online: true,
};

const syncResult = (extra: object = {}) => ({
  status: RUNNING,
  consoleUrl: 'https://mcctl.tail1.ts.net',
  hostIps: ['192.168.1.2', '100.64.0.5'],
  rerendered: ['alpha'],
  failed: [],
  recreateNeeded: [] as string[],
  warnings: [] as string[],
  composeService: 'added',
  fixedIPv4: '172.28.255.254',
  proxyProtocol: true,
  routerRecreateNeeded: false,
  routerRecreated: false,
  recreated: [] as string[],
  ...extra,
});

describe('mcctl tailscale', () => {
  useTerminalInput();
  let root: string;
  let out: string;
  let env: Map<string, string>;
  let agent: { start: any; stop: any; status: any; logs: any; networkSubnet: any };
  let setupCalls: any[];
  let setupImpl: (input: any) => Promise<any>;
  let recreateRouter: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prompts.isCancel).mockReturnValue(false);
    root = mkdtempSync(join(tmpdir(), 'mcctl-ts-'));
    writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
    out = '';
    vi.spyOn(console, 'log').mockImplementation((...a) => void (out += a.join(' ').replace(/\u001b\[[0-9;]*m/g, '') + '\n'));
    vi.spyOn(console, 'error').mockImplementation((...a) => void (out += a.join(' ').replace(/\u001b\[[0-9;]*m/g, '') + '\n'));
    env = new Map();
    agent = {
      start: vi.fn(),
      stop: vi.fn(async () => undefined),
      status: vi.fn(async () => RUNNING),
      logs: vi.fn(),
      networkSubnet: vi.fn(),
    };
    setupCalls = [];
    recreateRouter = vi.fn(async () => undefined);
    setupImpl = async (input) => {
      setupCalls.push(input);
      return syncResult();
    };
    vi.spyOn(tailscaleDeps, 'create').mockImplementation(((_paths: unknown) => ({
      agent,
      files: {
        readEnv: () => env,
        loadConfig: () => ({ tailscaleEnabled: true }),
      },
      setup: { execute: (i: unknown) => setupImpl(i) },
      recreateRouter,
      start: { execute: async () => syncResult() },
    })) as never);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('setup passes the flags to the use case and prints URL, node and IPv4', async () => {
    const code = await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-auth-abc', hostname: 'home' });
    expect(code).toBe(0);
    expect(setupCalls).toEqual([{ authKey: 'tskey-auth-abc', hostname: 'home' }]);
    expect(out).toContain('https://mcctl.tail1.ts.net');
    expect(out).toContain('100.64.0.5');
    expect(out).not.toContain('tskey-auth-abc');
  });

  it('setup passes --no-proxy-protocol and --recreate-router on, and nothing else by default', async () => {
    await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a', noProxyProtocol: true, recreateRouter: true });
    expect(setupCalls).toEqual([{ authKey: 'tskey-a', proxyProtocol: false, recreateRouter: true }]);
  });

  describe('router recreate (#900)', () => {
    const changed = (extra: object = {}) => async () => syncResult({ routerRecreateNeeded: true, ...extra });

    it('in a terminal asks to recreate mc-router (default yes) and does it on yes', async () => {
      setupImpl = changed();
      vi.mocked(prompts.confirm).mockResolvedValueOnce(true);
      expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
      expect(vi.mocked(prompts.confirm).mock.calls[0]![0]).toMatchObject({
        message: expect.stringContaining('Recreate mc-router now?'),
        initialValue: true,
      });
      expect(recreateRouter).toHaveBeenCalledTimes(1);
    });

    it('on no it prints the command instead', async () => {
      setupImpl = changed();
      vi.mocked(prompts.confirm).mockResolvedValueOnce(false);
      expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
      expect(recreateRouter).not.toHaveBeenCalled();
      expect(out).toContain('docker compose up -d router');
    });

    it('without a terminal never asks: prints the command, or recreates only with --recreate-router', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
      try {
        setupImpl = changed();
        expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
        expect(prompts.confirm).not.toHaveBeenCalled();
        expect(recreateRouter).not.toHaveBeenCalled();
        expect(out).toContain('docker compose up -d router');

        out = '';
        setupImpl = changed({ routerRecreated: true });
        expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a', recreateRouter: true })).toBe(0);
        expect(prompts.confirm).not.toHaveBeenCalled();
        expect(out).not.toContain('docker compose up -d router');
        expect(out).toContain('mc-router was recreated');
      } finally {
        Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
      }
    });

    it('does not ask when the router env did not change', async () => {
      expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
      expect(prompts.confirm).not.toHaveBeenCalled();
    });

    it('a failed recreate is a warning, exit stays 0', async () => {
      setupImpl = changed();
      vi.mocked(prompts.confirm).mockResolvedValueOnce(true);
      recreateRouter.mockRejectedValueOnce(new Error('compose down'));
      expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
      expect(out).toContain('compose down');
    });

    it('the init step never asks (the router is not running yet)', async () => {
      setupImpl = changed();
      const services = { setup: { execute: (i: any) => setupImpl(i) }, recreateRouter } as never;
      expect(await runTailscaleSetup(services, { authKey: 'tskey-a' }, { isTerminal: true }, { routerHint: false })).toBe(0);
      expect(prompts.confirm).not.toHaveBeenCalled();
    });
  });

  it('setup lists servers recreated while sleeping', async () => {
    setupImpl = async () => syncResult({ recreated: ['gamma'] });
    await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' });
    expect(out).toMatch(/gamma/);
  });

  it('setup lists running servers to recreate with the exact commands', async () => {
    setupImpl = async () => syncResult({ recreateNeeded: ['alpha', 'beta'], warnings: ['careful'] });
    expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(0);
    expect(out).toContain('mcctl stop alpha && mcctl start alpha');
    expect(out).toContain('mcctl stop beta && mcctl start beta');
    expect(out).toContain('careful');
  });

  it('setup prompts (masked) and retries when the use case needs a key', async () => {
    setupImpl = async (input) => {
      setupCalls.push(input);
      if (!input.authKey) throw new TailscaleError('invalid_input', 'A Tailscale auth key is required for the first login');
      return syncResult();
    };
    vi.mocked(prompts.password).mockResolvedValueOnce('tskey-auth-typed');
    expect(await tailscaleCommand({ root, subCommand: 'setup' })).toBe(0);
    expect(setupCalls.map((c) => c.authKey)).toEqual([undefined, 'tskey-auth-typed']);
    expect(vi.mocked(prompts.password).mock.calls[0]![0]).toMatchObject({ mask: expect.any(String) });
  });

  it('setup does not prompt without a terminal and fails with the use case message', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
    try {
      setupImpl = async () => {
        throw new TailscaleError('invalid_input', 'A Tailscale auth key is required for the first login');
      };
      expect(await tailscaleCommand({ root, subCommand: 'setup' })).toBe(1);
      expect(prompts.password).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    }
  });

  it('runTailscaleSetup uses the given terminal, not the global stdin', async () => {
    setupImpl = async () => {
      throw new TailscaleError('auth_key_required', 'no key');
    };
    const services = { setup: { execute: (i: any) => setupImpl(i) } } as never;
    expect(await runTailscaleSetup(services, {}, { isTerminal: false })).toBe(1);
    expect(prompts.password).not.toHaveBeenCalled();
  });

  it('setup exits 1 on an invalid key', async () => {
    setupImpl = async () => {
      throw new TailscaleError('auth_key_invalid', 'Tailscale rejected the auth key');
    };
    expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-bad' })).toBe(1);
    expect(prompts.password).not.toHaveBeenCalled();
  });

  it('setup reports a plain error with exit 1 instead of throwing', async () => {
    setupImpl = async () => {
      throw new Error('EACCES: permission denied');
    };
    expect(await tailscaleCommand({ root, subCommand: 'setup', authKey: 'tskey-a' })).toBe(1);
    expect(out).toContain('EACCES');
  });

  it('stop stops the sidecar', async () => {
    expect(await tailscaleCommand({ root, subCommand: 'stop' })).toBe(0);
    expect(agent.stop).toHaveBeenCalled();
  });

  it('status --json has the documented shape', async () => {
    env.set('ROUTER_RECEIVE_PROXY_PROTOCOL', 'true');
    expect(await tailscaleCommand({ root, subCommand: 'status', json: true })).toBe(0);
    expect(JSON.parse(out)).toEqual({
      setUp: true,
      container: 'running',
      backendState: 'Running',
      node: 'mcctl',
      dnsName: 'mcctl.tail1.ts.net',
      tailnetIPv4: '100.64.0.5',
      consoleUrl: 'https://mcctl.tail1.ts.net',
      httpsCertificates: true,
      serveConfigured: true,
      proxyProtocol: true,
      online: true,
    });
  });

  it('status --json includes authUrl on NeedsLogin and proxyProtocol is false by default', async () => {
    agent.status = vi.fn(async () => ({
      ...RUNNING,
      backendState: 'NeedsLogin',
      dnsName: null,
      tailnetIPv4: null,
      certDomain: null,
      authUrl: 'https://login.tailscale.com/a/1',
    }));
    await tailscaleCommand({ root, subCommand: 'status', json: true });
    const json = JSON.parse(out);
    expect(json.authUrl).toBe('https://login.tailscale.com/a/1');
    expect(json.consoleUrl).toBeNull();
    expect(json.proxyProtocol).toBe(false);
  });

  it('status prints PROXY protocol on/off', async () => {
    await tailscaleCommand({ root, subCommand: 'status' });
    expect(out).toMatch(/PROXY protocol:\s+off/);
  });

  it('fails when the platform is not initialized', async () => {
    rmSync(join(root, 'docker-compose.yml'));
    expect(await tailscaleCommand({ root, subCommand: 'status' })).toBe(1);
  });

  it('rejects an unknown subcommand', async () => {
    expect(await tailscaleCommand({ root })).toBe(1);
  });
});
