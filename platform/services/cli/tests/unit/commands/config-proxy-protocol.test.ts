/** mcctl config <server> --proxy-protocol on|off (#901) */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const setProxy = vi.fn();
const runtime = { start: vi.fn(), stop: vi.fn(), recreate: vi.fn(), restart: vi.fn() };

vi.mock('@minecraft-docker/shared', async () => {
  const actual = await vi.importActual<typeof import('@minecraft-docker/shared')>('@minecraft-docker/shared');
  return { ...actual, setServerProxyProtocol: (...a: unknown[]) => setProxy(...a) };
});
vi.mock('../../../src/infrastructure/index.js', () => ({
  getContainer: () => ({ serverProxyProtocolDeps: { fake: true }, containerRuntime: runtime }),
}));

import { ProxyProtocolError, ServerSpecError } from '@minecraft-docker/shared';
import { configCommand } from '../../../src/commands/config.js';

const ok = (enabled: boolean, changed = true) => ({
  server: 'alpha', enabled, changed, paperGlobalPath: '/x/paper-global.yml', recreateRequired: true,
});

describe('mcctl config --proxy-protocol (#901)', () => {
  let root: string;
  let out: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    root = mkdtempSync(join(tmpdir(), 'mcctl-cli-proxy-'));
    writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
    mkdirSync(join(root, 'servers', 'alpha'), { recursive: true });
    writeFileSync(join(root, 'servers', 'alpha', 'config.env'), 'TYPE=PAPER\n');
    out = [];
    const cap = (...a: unknown[]) => out.push(a.join(' '));
    vi.spyOn(console, 'log').mockImplementation(cap);
    vi.spyOn(console, 'error').mockImplementation(cap);
    vi.spyOn(console, 'warn').mockImplementation(cap);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  const text = () => out.join('\n');
  const run = (proxyProtocol: string | boolean | undefined, json = false) =>
    configCommand({ root, serverName: 'alpha', proxyProtocol, json });

  it('on: enables, warns, prints the recreate note, never recreates', async () => {
    setProxy.mockResolvedValue(ok(true));
    expect(await run('on')).toBe(0);
    expect(setProxy).toHaveBeenCalledWith({ fake: true }, 'alpha', true);
    expect(text()).toContain('PROXY protocol on for alpha');
    expect(text()).toContain('mcctl stop alpha && mcctl start alpha (restart does not apply; container must be recreated)');
    expect(text()).toMatch(/auto-scale/i);
    for (const fn of Object.values(runtime)) expect(fn).not.toHaveBeenCalled();
  });

  it('off (case-insensitive): disables, recreate note but no join warning', async () => {
    setProxy.mockResolvedValue(ok(false));
    expect(await run('OFF')).toBe(0);
    expect(setProxy).toHaveBeenCalledWith({ fake: true }, 'alpha', false);
    expect(text()).toContain('PROXY protocol off for alpha');
    expect(text()).toContain('container must be recreated');
    expect(text()).not.toMatch(/auto-scale/i);
  });

  it('already on: says so and still prints the recreate note', async () => {
    setProxy.mockResolvedValue(ok(true, false));
    expect(await run('on')).toBe(0);
    expect(text()).toContain('already on');
    expect(text()).toContain('container must be recreated');
  });

  it('--json prints the result', async () => {
    setProxy.mockResolvedValue(ok(true));
    expect(await run('on', true)).toBe(0);
    expect(JSON.parse(out[0]!)).toEqual({
      server: 'alpha', proxyProtocol: true, changed: true, recreateRequired: true, paperGlobalPath: '/x/paper-global.yml',
    });
  });

  it.each(['maybe', true, ''])('rejects %j and names on/off', async (v) => {
    expect(await run(v)).toBe(1);
    expect(text()).toMatch(/on.*off/);
    expect(setProxy).not.toHaveBeenCalled();
  });

  it('prints an unsupported-type error as-is', async () => {
    const msg = "Cannot enable PROXY protocol for 'alpha': PROXY protocol is supported only for PAPER, PURPUR and FOLIA servers (type is FABRIC)";
    setProxy.mockRejectedValue(new ServerSpecError('invalid_spec', msg));
    expect(await run('on')).toBe(1);
    expect(text()).toContain(msg);
    expect(text()).not.toContain('recreated');
  });

  it('prints a router_too_old error as-is', async () => {
    const msg = 'mc-router is too old; run mcctl upgrade first';
    setProxy.mockRejectedValue(new ProxyProtocolError('router_too_old', msg, 'alpha'));
    expect(await run('on')).toBe(1);
    expect(text()).toContain(msg);
  });
});
