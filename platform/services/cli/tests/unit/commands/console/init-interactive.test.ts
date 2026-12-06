import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as clack from '@clack/prompts';
import { consoleInitCommand } from '../../../../src/commands/console/init.js';
import { useTerminalInput } from '../../../terminal-input.js';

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
  useTerminalInput();
  afterEach(() => vi.clearAllMocks());

  it('collects admin credentials and permits cancellation at the open-mode confirmation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcctl-console-tty-'));
    try {
      writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
      vi.mocked(clack.multiselect).mockResolvedValue(['api', 'console']);
      vi.mocked(clack.text).mockResolvedValueOnce('admin@example.com').mockResolvedValueOnce('Admin');
      vi.mocked(clack.password).mockResolvedValue('ValidPass9');
      vi.mocked(clack.select).mockResolvedValue('open');
      vi.mocked(clack.confirm).mockResolvedValue(false);
      expect(await consoleInitCommand({ root })).toBe(0);
      expect(clack.text).toHaveBeenCalledTimes(2);
      expect(clack.password).toHaveBeenCalledOnce();
      expect(clack.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
