import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { runCli, runCliWithTimeout, isCliBuild } from './helpers.js';

describe('CLI Init Command', () => {
  beforeAll(async () => {
    const built = await isCliBuild();
    if (!built) {
      throw new Error('CLI not built. Run "pnpm build" in cli directory first.');
    }
  });

  describe('mcctl init --help', () => {
    it('should display init command help', async () => {
      const result = await runCli(['init', '--help']);

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('init');
    });

    it('should show available flags', async () => {
      const result = await runCli(['init', '--help']);

      expect(result.stdout).toMatch(/--skip-docker|--skip-validation|--reconfigure/);
    });
  });

  describe('mcctl init (already initialized)', () => {
    it('should detect existing initialization', async () => {
      const root = mkdtempSync(join(tmpdir(), 'mcctl-init-existing-'));
      const compose = join(root, 'docker-compose.yml');
      const original = 'services: {}\n';
      try {
        writeFileSync(compose, original);
        const result = await runCliWithTimeout(['init', '--root', root], 10000);

        expect(result.exitCode).toBe(0);
        expect(result.stdout + result.stderr).toContain('already initialized');
        expect(readFileSync(compose, 'utf8')).toBe(original);
        expect(readdirSync(root)).toEqual(['docker-compose.yml']);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe('mcctl init --reconfigure --help', () => {
    it('should show reconfigure option in help', async () => {
      const result = await runCli(['init', '--help']);

      expect(result.stdout).toContain('reconfigure');
    });
  });
});
