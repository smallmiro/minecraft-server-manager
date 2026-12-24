// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const dir = mkdtempSync(join(tmpdir(), 'console-db-'));
process.env.DATABASE_URL = join(dir, 'mcctl.db');

vi.mock('@minecraft-docker/shared/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@minecraft-docker/shared/utils')>();
  return { ...actual, applySqliteSettings: vi.fn(actual.applySqliteSettings) };
});

describe('console sqlite handle (#673)', () => {
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('uses the shared SQLite settings', async () => {
    const { sqlite } = await import('../db');
    const { applySqliteSettings } = await import('@minecraft-docker/shared/utils');
    expect(applySqliteSettings).toHaveBeenCalledWith(sqlite);
    expect(sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
    expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(sqlite.pragma('synchronous', { simple: true })).toBe(1);
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    sqlite.close();
  });

  // next build loads this module in parallel workers; sharing one file there hits SQLITE_BUSY (#1109)
  it('keeps next build off the database file', async () => {
    vi.resetModules();
    const file = join(dir, 'build.db');
    process.env.DATABASE_URL = file;
    process.env.NEXT_PHASE = 'phase-production-build';
    try {
      const { sqlite } = await import('../db');
      expect(sqlite.memory).toBe(true);
      expect(sqlite.prepare('SELECT 1 FROM users LIMIT 1').all()).toEqual([]);
      expect(existsSync(file)).toBe(false);
      sqlite.close();
    } finally {
      delete process.env.NEXT_PHASE;
    }
  });
});
