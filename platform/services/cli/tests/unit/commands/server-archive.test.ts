import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as legacyTar from 'tar-legacy';
import { serverBackupCommand } from '../../../src/commands/server-backup.js';
import { serverRestoreCommand } from '../../../src/commands/server-restore.js';

describe('server configuration archives (#972)', () => {
  let root: string;
  let server: string;
  let output: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-archive-'));
    server = join(root, 'servers', 'demo');
    mkdirSync(server, { recursive: true });
    writeFileSync(join(root, 'docker-compose.yml'), 'services: {}');
    writeFileSync(join(server, 'docker-compose.yml'), 'services: {}');
    writeFileSync(join(server, 'config.env'), 'TYPE=VANILLA\n');
    vi.spyOn(console, 'log').mockImplementation((line) => { output = line; });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('lists the saved description and restores the original files without extracting the manifest', async () => {
    const options = { root, serverName: 'demo', json: true };
    const message = '월드 before update';
    expect(await serverBackupCommand({ ...options, message })).toBe(0);
    const { backupId } = JSON.parse(output);

    expect(await serverBackupCommand({ ...options, list: true })).toBe(0);
    expect(JSON.parse(output).backups).toMatchObject([
      { id: backupId, description: message, fileCount: 2 },
    ]);

    const config = join(server, 'config.env');
    writeFileSync(config, 'TYPE=PAPER\n');
    expect(await serverRestoreCommand({ ...options, backupId })).toBe(0);
    expect(readFileSync(config, 'utf8')).toBe('TYPE=VANILLA\n');
    expect(() => readFileSync(join(server, 'manifest.json'))).toThrow(/ENOENT/);
  });

  it('reads tar 7 backups and rejects malformed manifests before overwriting the server', async () => {
    const dir = join(root, 'backups', 'servers', 'demo');
    mkdirSync(dir, { recursive: true });
    const options = { root, serverName: 'demo', backupId: 'old', json: true };
    const archive = { file: join(dir, 'old.tar.gz'), cwd: root, gzip: true };
    const files = ['manifest.json', 'config.env'];
    writeFileSync(join(root, 'config.env'), 'TYPE=PAPER\n');
    writeFileSync(join(root, 'manifest.json'), '{bad json');
    await legacyTar.create(archive, files);
    expect(await serverRestoreCommand(options)).toBe(1);
    expect(JSON.parse(output).error).toBe('invalid_backup');
    expect(readFileSync(join(server, 'config.env'), 'utf8')).toBe('TYPE=VANILLA\n');

    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ files: [{ path: 'config.env' }] }));
    await legacyTar.create(archive, files);
    expect(await serverRestoreCommand(options)).toBe(0);
    expect(readFileSync(join(server, 'config.env'), 'utf8')).toBe('TYPE=PAPER\n');
  });
});
