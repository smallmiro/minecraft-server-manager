import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as clack from '@clack/prompts';
import { consoleInitCommand } from '../../../../src/commands/console/init.js';

vi.mock('@clack/prompts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@clack/prompts')>(),
  multiselect: vi.fn(),
  confirm: vi.fn(),
  select: vi.fn(),
  text: vi.fn(),
  password: vi.fn(),
}));
vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@minecraft-docker/shared')>(),
  checkConsolePrerequisites: () => ({ allSatisfied: true, results: [], warnings: [] }),
}));

describe('interactive console initialization', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('uses the supplied stdin for passwords and terminal detection', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcctl-console-input-'));
    try {
      writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
      const input = { isTerminal: false, readLine: vi.fn(async () => 'weak') };
      vi.spyOn(process, 'stdin', 'get').mockImplementation(() => { throw new Error('process stdin was accessed'); });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const status = await consoleInitCommand({
        root, services: 'console', adminEmail: 'admin@example.com', adminName: 'Admin', passwordStdin: true, accessMode: 'internal',
      }, input);
      expect(status).toBe(1);
      expect(errors.mock.calls.flat().join(' ')).toContain('--password-stdin');
      expect(input.readLine).toHaveBeenCalledOnce();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    [undefined, '--access-mode'],
    ['ip-whitelist', '--allowed-ips'],
    ['api-key-ip', '--allowed-ips'],
    ['open', '--yes'],
  ])('reports missing flags before reading a password in %s mode', async (mode, missingFlag) => {
    const root = mkdtempSync(join(tmpdir(), 'mcctl-console-input-'));
    try {
      writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
      const readLine = vi.fn(async (): Promise<string> => { throw new Error('blocked reading stdin'); });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const status = await consoleInitCommand({
        root, services: 'console', adminEmail: 'admin@example.com', adminName: 'Admin',
        passwordStdin: true, accessMode: mode,
      }, { isTerminal: false, readLine });
      expect(status).toBe(1);
      expect(readLine).not.toHaveBeenCalled();
      expect(errors.mock.calls.flat().join(' ')).toContain(missingFlag);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('collects admin credentials and permits cancellation at the open-mode confirmation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcctl-console-tty-'));
    try {
      writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
      vi.mocked(clack.multiselect).mockResolvedValue(['api', 'console']);
      vi.mocked(clack.text).mockResolvedValueOnce('admin@example.com').mockResolvedValueOnce('Admin');
      vi.mocked(clack.password).mockResolvedValue('ValidPass9');
      vi.mocked(clack.select).mockResolvedValue('open');
      vi.mocked(clack.confirm).mockResolvedValue(false);
      const input = { isTerminal: true, readLine: vi.fn(async () => '') };
      expect(await consoleInitCommand({ root }, input)).toBe(0);
      expect(clack.text).toHaveBeenCalledTimes(2);
      expect(clack.password).toHaveBeenCalledOnce();
      expect(clack.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
