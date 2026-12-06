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

const ok = (enabled: boolean, changed = true, extra: Record<string, unknown> = {}) => ({
  server: 'alpha', enabled, changed, paperGlobalPath: '/x/paper-global.yml',
  recreated: false, recreateRequired: false, ...extra,
});
const RECREATE_NOTE = 'mcctl stop alpha && mcctl start alpha (restart does not apply; container must be recreated)';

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

  it('running (recreateRequired), on: recreate note and auto-scale warning, never calls the runtime', async () => {
    setProxy.mockResolvedValue(ok(true, true, { recreateRequired: true }));
    expect(await run('on')).toBe(0);
    expect(setProxy).toHaveBeenCalledWith({ fake: true }, 'alpha', true);
    expect(text()).toContain('PROXY protocol on for alpha');
    expect(text()).toContain(RECREATE_NOTE);
    expect(text()).toMatch(/auto-scale/i);
    for (const fn of Object.values(runtime)) expect(fn).not.toHaveBeenCalled();
  });

  it('running, off (case-insensitive): recreate note but no join warning', async () => {
    setProxy.mockResolvedValue(ok(false, true, { recreateRequired: true }));
    expect(await run('OFF')).toBe(0);
    expect(setProxy).toHaveBeenCalledWith({ fake: true }, 'alpha', false);
    expect(text()).toContain('PROXY protocol off for alpha');
    expect(text()).toContain(RECREATE_NOTE);
    expect(text()).not.toMatch(/auto-scale wake starts/i);
  });

  it('recreated: confirms, no Apply-with note, no join warning', async () => {
    setProxy.mockResolvedValue(ok(true, true, { recreated: true }));
    expect(await run('on')).toBe(0);
    expect(text()).toContain(
      'Stopped container recreated with the new setting; it applies on the next start (including an auto-scale wake)');
    expect(text()).not.toContain('Apply with');
    expect(text()).not.toContain('players cannot join');
  });

  it('recreateWarning: printed, exit 0, recreate note kept when still required', async () => {
    setProxy.mockResolvedValue(ok(true, true, { recreateRequired: true, recreateWarning: 'compose failed: boom' }));
    expect(await run('on')).toBe(0);
    expect(text()).toContain('compose failed: boom');
    expect(text()).toContain(RECREATE_NOTE);
  });

  it('neither (no container / already matching): no recreate note', async () => {
    setProxy.mockResolvedValue(ok(true, false));
    expect(await run('on')).toBe(0);
    expect(text()).toContain('already on');
    expect(text()).not.toContain('Apply with');
    expect(text()).not.toContain('recreated');
    expect(text()).not.toMatch(/auto-scale/i);
  });

  it('--json prints the result', async () => {
    setProxy.mockResolvedValue(ok(true, true, { recreated: true }));
    expect(await run('on', true)).toBe(0);
    expect(JSON.parse(out[0]!)).toEqual({
      server: 'alpha', proxyProtocol: true, changed: true, recreated: true, recreateRequired: false,
      paperGlobalPath: '/x/paper-global.yml',
    });
  });

  it('--json includes recreateWarning when present', async () => {
    setProxy.mockResolvedValue(ok(true, true, { recreateRequired: true, recreateWarning: 'boom' }));
    expect(await run('on', true)).toBe(0);
    expect(JSON.parse(out[0]!)).toMatchObject({ recreated: false, recreateRequired: true, recreateWarning: 'boom' });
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
