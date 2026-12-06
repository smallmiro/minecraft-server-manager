import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, isCliBuild } from './helpers.js';

describe('CLI Config Commands', () => {
  beforeAll(async () => {
    const built = await isCliBuild();
    if (!built) {
      throw new Error('CLI not built. Run "pnpm build" in cli directory first.');
    }
  });

  describe('mcctl config --help', () => {
    it('should display config command help', async () => {
      const result = await runCli(['config', '--help']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('config');
    });
  });

  describe('mcctl update --help', () => {
    it('should display update command help', async () => {
      const result = await runCli(['update', '--help']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('update');
    });
  });

  describe('mcctl migrate --help', () => {
    it('should display migrate command help', async () => {
      const result = await runCli(['migrate', '--help']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('migrate');
    });
  });

  // Only the paths that stop before the router/Docker are covered here (#901).
  describe('mcctl config --proxy-protocol (no Docker)', () => {
    let root: string;
    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'mcctl-e2e-proxy-'));
      writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
      mkdirSync(join(root, 'servers', 'alpha'), { recursive: true });
      writeFileSync(join(root, 'servers', 'alpha', 'config.env'), 'TYPE=PAPER\n');
    });
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    it('rejects a value other than on/off', async () => {
      const result = await runCli(['config', 'alpha', '--proxy-protocol', 'maybe', '--root', root]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/on, off/);
    });

    it('requires a server name', async () => {
      const result = await runCli(['config', '--proxy-protocol', 'on', '--root', root]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain('Server name is required');
    });

    it('reports an unknown server', async () => {
      const result = await runCli(['config', 'nosuch', '--proxy-protocol', 'on', '--root', root]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout + result.stderr).toContain("'nosuch' not found");
    });
  });
});
