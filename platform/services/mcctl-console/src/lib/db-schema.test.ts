import { describe, it, expect, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { getTableColumns } from 'drizzle-orm';
import { sessions } from './schema';

// better-auth 1.7's admin plugin stores impersonatedBy on sessions (#910)
describe('sessions.impersonatedBy', () => {
  let dir: string | undefined;

  afterEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_URL;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('is part of the Drizzle sessions table', () => {
    expect(getTableColumns(sessions).impersonatedBy?.name).toBe('impersonated_by');
  });

  it('is added to an existing database on startup, keeping its sessions', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mcctl-db-'));
    const file = path.join(dir, 'mcctl.db');
    const old = new Database(file);
    old.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        email_verified INTEGER NOT NULL DEFAULT 0, image TEXT, role TEXT NOT NULL DEFAULT 'user',
        banned INTEGER DEFAULT 0, ban_reason TEXT, ban_expires INTEGER,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
        ip_address TEXT, user_agent TEXT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO users (id, name, email, created_at, updated_at) VALUES ('u1', 'a', 'a@example.com', 1, 1);
      INSERT INTO sessions (id, expires_at, token, user_id, created_at, updated_at) VALUES ('s1', 9, 't1', 'u1', 1, 1);
    `);
    old.close();

    process.env.DATABASE_URL = file;
    const { sqlite } = await import('./db');
    try {
      const columns = (sqlite.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).map((c) => c.name);
      expect(columns).toContain('impersonated_by');
      expect(sqlite.prepare('SELECT token FROM sessions').get()).toEqual({ token: 't1' });
    } finally {
      sqlite.close();
    }
  });
});
