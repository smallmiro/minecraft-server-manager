import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const spawnSync = vi.hoisted(() => vi.fn(() => ({ status: 0 })));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync,
}));

const { syncAgentFilesWithInstalledCli } = await import('../../../src/lib/agent-files-report.js');

describe('syncAgentFilesWithInstalledCli', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'agent-sync-')); spawnSync.mockClear(); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs the installed CLI again, so the new version writes the files', () => {
    writeFileSync(join(root, 'docker-compose.yml'), '');
    writeFileSync(join(root, '.mcctl.json'), '{}');
    syncAgentFilesWithInstalledCli(root);
    expect(spawnSync).toHaveBeenCalledWith(process.execPath,
      [process.argv[1], 'upgrade', '--agent-files-only', '--root', root], { stdio: 'inherit' });
  });

  it('does nothing without an installation', () => {
    syncAgentFilesWithInstalledCli(root);
    expect(spawnSync).not.toHaveBeenCalled();
  });
});
