import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTerminalInput } from '../../terminal-input.js';
import { initCommand } from '../../../src/commands/init.js';
import { tailscaleDeps } from '../../../src/commands/tailscale.js';
import * as promptsModule from '@clack/prompts';
import { TailscaleError } from '@minecraft-docker/shared';
import { execSync } from 'node:child_process';

vi.mock('@clack/prompts');
vi.mock('../../../src/lib/prompts/ip-select.js', () => ({
  selectHostIPs: vi.fn(async () => '192.168.1.100'),
  getNetworkInterfaces: vi.fn(() => []),
}));
vi.mock('@minecraft-docker/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@minecraft-docker/shared')>();
  return { ...actual, checkPlatformPrerequisites: vi.fn(() => ({ hasErrors: false, results: [] })) };
});
vi.mock('node:child_process', () => ({ execFile: vi.fn(), execSync: vi.fn(), spawnSync: vi.fn() }));

const result = {
  status: { hostname: 'mcctl', tailnetIPv4: '100.64.0.5' },
  consoleUrl: 'https://mcctl.tail1.ts.net',
  warnings: [],
  failed: [],
  recreateNeeded: [],
};

describe('init command - Tailscale step', () => {
  useTerminalInput();
  const testRoot = join(process.cwd(), 'tests', `.tmp-ts-init-${process.pid}`);
  let setup: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    rmSync(testRoot, { recursive: true, force: true });
    mkdirSync(testRoot, { recursive: true });
    vi.mocked(promptsModule.isCancel).mockReturnValue(false);
    vi.mocked(execSync).mockReturnValue(Buffer.from(''));
    setup = vi.fn(async () => result);
    vi.spyOn(tailscaleDeps, 'create').mockImplementation((() => ({ setup: { execute: setup } })) as never);
  });
  afterEach(() => {
    vi.mocked(tailscaleDeps.create).mockRestore();
    if (existsSync(testRoot)) rmSync(testRoot, { recursive: true, force: true });
  });

  const base = { root: testRoot, skipValidation: true, hostIp: '192.168.1.100', noPlayit: true };

  it('--tailscale-key runs setup with the key after the platform is created', async () => {
    expect(await initCommand({ ...base, tailscaleKey: 'tskey-auth-abc' })).toBe(0);
    expect(setup).toHaveBeenCalledWith({ authKey: 'tskey-auth-abc' });
    expect(promptsModule.password).not.toHaveBeenCalled();
  });

  it('--no-tailscale skips the step without prompting', async () => {
    expect(await initCommand({ ...base, noTailscale: true })).toBe(0);
    expect(setup).not.toHaveBeenCalled();
    expect(promptsModule.confirm).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/Tailscale/) }));
  });

  it('non-interactive without either flag skips Tailscale', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
    try {
      expect(await initCommand({ ...base })).toBe(0);
      expect(setup).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    }
  });

  it('interactive: confirm then masked key prompt', async () => {
    vi.mocked(promptsModule.confirm).mockResolvedValueOnce(true);
    vi.mocked(promptsModule.password).mockResolvedValueOnce('tskey-auth-typed');
    expect(await initCommand({ ...base })).toBe(0);
    expect(setup).toHaveBeenCalledWith({ authKey: 'tskey-auth-typed' });
  });

  it('interactive: a malformed typed key is re-prompted once', async () => {
    vi.mocked(promptsModule.confirm).mockResolvedValueOnce(true);
    vi.mocked(promptsModule.password).mockResolvedValueOnce('nope').mockResolvedValueOnce('tskey-auth-good');
    expect(await initCommand({ ...base })).toBe(0);
    expect(promptsModule.password).toHaveBeenCalledTimes(2);
    expect(setup).toHaveBeenCalledWith({ authKey: 'tskey-auth-good' });
  });

  it('interactive: two malformed keys skip Tailscale with a message', async () => {
    vi.mocked(promptsModule.confirm).mockResolvedValueOnce(true);
    vi.mocked(promptsModule.password).mockResolvedValueOnce('nope').mockResolvedValueOnce('nope2');
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a.join(' ')));
    expect(await initCommand({ ...base })).toBe(0);
    expect(setup).not.toHaveBeenCalled();
    expect(errors.join('\n')).toContain('mcctl tailscale setup');
  });

  it('interactive: declining skips', async () => {
    vi.mocked(promptsModule.confirm).mockResolvedValueOnce(false);
    expect(await initCommand({ ...base })).toBe(0);
    expect(setup).not.toHaveBeenCalled();
  });

  it('a failed setup does not fail init and says how to retry', async () => {
    setup.mockRejectedValueOnce(new TailscaleError('login_timeout', 'did not reach Running'));
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a.join(' ')));
    expect(await initCommand({ ...base, tailscaleKey: 'tskey-auth-abc' })).toBe(0);
    expect(errors.join('\n')).toContain('did not reach Running');
  });

  it('a plain error in setup (EACCES, docker failure) does not crash init', async () => {
    setup.mockRejectedValueOnce(new Error('EACCES: permission denied, open .env'));
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a.join(' ')));
    expect(await initCommand({ ...base, tailscaleKey: 'tskey-auth-abc' })).toBe(0);
    expect(errors.join('\n')).toContain('EACCES');
    expect(errors.join('\n')).toContain('mcctl tailscale setup');
  });

  it('rejects --tailscale-key together with --no-tailscale', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a.join(' ')));
    expect(await initCommand({ ...base, tailscaleKey: 'tskey-auth-abc', noTailscale: true })).toBe(1);
    expect(errors.join('\n')).toContain('--no-tailscale');
    expect(existsSync(join(testRoot, '.mcctl.json'))).toBe(false);
  });

  it.each([{}, { reconfigure: true }])('warns that --tailscale-key is ignored on an initialized platform %j', async (extra) => {
    writeFileSync(join(testRoot, 'docker-compose.yml'), 'services: {}\n');
    writeFileSync(join(testRoot, '.mcctl.json'), '{}');
    vi.mocked(promptsModule.multiselect).mockResolvedValue([] as never);
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a.join(' ')));
    await initCommand({ ...base, tailscaleKey: 'tskey-auth-abc', ...extra });
    expect(errors.join('\n')).toContain('mcctl tailscale setup');
    expect(setup).not.toHaveBeenCalled();
  });

  it('--skip-docker defers setup', async () => {
    expect(await initCommand({ ...base, skipDocker: true, tailscaleKey: 'tskey-auth-abc' })).toBe(0);
    expect(setup).not.toHaveBeenCalled();
  });

  it('rejects an invalid key before creating anything', async () => {
    expect(await initCommand({ ...base, tailscaleKey: 'nope' })).toBe(1);
    expect(existsSync(join(testRoot, '.mcctl.json'))).toBe(false);
  });
});
