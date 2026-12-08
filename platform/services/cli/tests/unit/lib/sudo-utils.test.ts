/**
 * promptSudoPasswordIfNeeded (#675): without a password the avahi registrar
 * tries `sudo -n` (NOPASSWD or cached credentials), so the prompt must not
 * say that Enter skips mDNS.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const clack = vi.hoisted(() => ({
  password: vi.fn(),
  isCancel: vi.fn(() => false),
  log: { info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@clack/prompts', () => clack);
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: vi.fn(() => true), // avahi installed
}));

import { promptSudoPasswordIfNeeded } from '../../../src/lib/sudo-utils.js';

const said = () => [...clack.log.info.mock.calls, ...clack.log.warn.mock.calls].flat().join('\n');

describe('promptSudoPasswordIfNeeded', () => {
  const ttyBefore = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const setTTY = (value: boolean) => Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MCCTL_SUDO_PASSWORD', '');
    setTTY(true);
  });

  afterEach(() => {
    if (ttyBefore) Object.defineProperty(process.stdin, 'isTTY', ttyBefore);
    else delete (process.stdin as { isTTY?: boolean }).isTTY;
  });

  it('says that Enter tries sudo without a password, not that it skips mDNS', async () => {
    clack.password.mockResolvedValue('');
    expect(await promptSudoPasswordIfNeeded()).toBeUndefined();
    const message = clack.password.mock.calls[0]![0].message as string;
    expect(message).not.toMatch(/skip/i);
    expect(message).toMatch(/without a password/i);
    expect(said()).toMatch(/without a password/i);
    expect(said()).not.toMatch(/will not be registered/);
  });

  it('returns a typed password', async () => {
    clack.password.mockResolvedValue('s3cret');
    expect(await promptSudoPasswordIfNeeded()).toBe('s3cret');
  });

  // #943: clack cannot open a non-TTY stdin (uv_tty_init EINVAL), which crashed `mcctl create` in scripts
  it('does not prompt without a terminal and goes on as if Enter was pressed', async () => {
    setTTY(false);
    expect(await promptSudoPasswordIfNeeded()).toBeUndefined();
    expect(clack.password).not.toHaveBeenCalled();
    expect(said()).toMatch(/without a password/i);
  });

  it('still uses a password given by option or env without a terminal', async () => {
    setTTY(false);
    expect(await promptSudoPasswordIfNeeded('opt')).toBe('opt');
    vi.stubEnv('MCCTL_SUDO_PASSWORD', 'env');
    expect(await promptSudoPasswordIfNeeded()).toBe('env');
    expect(clack.password).not.toHaveBeenCalled();
  });
});
