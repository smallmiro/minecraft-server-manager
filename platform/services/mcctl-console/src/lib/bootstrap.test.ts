// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { verifyPassword } from 'better-auth/crypto';

describe('console bootstrap on a dedicated claim', () => {
  let dir: string;
  let file: string;
  const password = 'A1-test-only secret';
  const email = 'Owner@example.test';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mcctl-auth-'));
    file = join(dir, 'mcctl.db');
    writeFileSync(join(dir, 'email'), email + '\n');
    writeFileSync(join(dir, 'password'), password + '\n');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(dir, { force: true, recursive: true });
  });

  function run(overrides: Record<string, string> = {}) {
    const result = spawnSync(process.execPath, ['bin/bootstrap.mjs'], {
      encoding: 'utf8',
      env: { ...process.env, MCCTL_RUNTIME: 'kubernetes', DATABASE_URL: file,
        MCCTL_BOOTSTRAP_DIR: dir, ...overrides },
    });
    for (const secret of [email, password, 'bad-value']) {
      expect((result.stdout + result.stderr).toLowerCase()).not.toContain(secret.toLowerCase());
    }
    return result;
  }

  it('persists one usable admin, sessions and grants across reinitialization and replacement', async () => {
    expect(run().status).toBe(0);
    const db = new Database(file);
    const admin = db.prepare(`
      SELECT u.id, u.email, u.role, a.password FROM users u JOIN accounts a ON a.user_id=u.id
      WHERE a.provider_id='credential'
    `).get() as { id: string; password: string };
    expect(admin).toMatchObject({ email: email.toLowerCase(), role: 'admin' });
    expect(await verifyPassword({ hash: admin.password, password })).toBe(true);
    db.prepare("INSERT INTO user_servers VALUES ('grant', ?, 'alpha', 'manage', 1, 1)").run(admin.id);
    db.prepare(`INSERT INTO sessions (id, expires_at, token, user_id, created_at, updated_at)
                VALUES ('s', 2000000000, 'token', ?, 1, 1)`).run(admin.id);
    db.close();

    writeFileSync(join(dir, 'email'), 'replacement@example.test');
    writeFileSync(join(dir, 'password'), 'Replacement2');
    expect(run().status).toBe(0);
    expect(run({ MCCTL_BOOTSTRAP_DIR: '' }).status).toBe(0);
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('DATABASE_URL', file);
    const { sqlite } = await import('./db');
    try {
      expect(sqlite.prepare('SELECT id,role FROM users').all()).toEqual([{ id: admin.id, role: 'admin' }]);
      expect(sqlite.prepare('SELECT password FROM accounts').all()).toEqual([{ password: admin.password }]);
      expect(sqlite.prepare('SELECT permission FROM user_servers WHERE user_id=?').get(admin.id)).toEqual({ permission: 'manage' });
      expect(sqlite.prepare('SELECT token FROM sessions WHERE user_id=?').get(admin.id)).toEqual({ token: 'token' });
    } finally {
      sqlite.close();
    }
  });

  it('fails closed on a missing or invalid Secret and permits retry', () => {
    expect(run({ MCCTL_BOOTSTRAP_DIR: join(dir, 'missing') }).stderr).toMatch(/Secret/);
    writeFileSync(join(dir, 'password'), 'bad-value');
    const invalid = run();
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toMatch(/password/);
    writeFileSync(join(dir, 'password'), password);
    expect(run().status).toBe(0);
  });

  it('rolls back both records and redacts database diagnostics when account creation fails', () => {
    expect(run({ MCCTL_BOOTSTRAP_DIR: '' }).status).toBe(1);
    const db = new Database(file);
    try {
      db.exec(`CREATE TRIGGER abort_account BEFORE INSERT ON accounts
               BEGIN SELECT RAISE(ABORT, 'bad-value'); END`);
      const failed = run();
      expect(failed.status).toBe(1);
      expect(failed.stderr).toMatch(/database/);
      expect(db.prepare('SELECT id FROM users').all()).toEqual([]);
      expect(db.prepare('SELECT id FROM accounts').all()).toEqual([]);
      db.exec('DROP TRIGGER abort_account');
      expect(run().status).toBe(0);
    } finally {
      db.close();
    }
  });

  it('refuses to take over a populated store with no admin', () => {
    expect(run().status).toBe(0);
    const db = new Database(file);
    db.exec("UPDATE users SET role='user'");
    expect(run().status).toBe(1);
    expect(db.prepare('SELECT role FROM users').all()).toEqual([{ role: 'user' }]);
    db.close();
  });

  it('requires explicit Kubernetes storage and never silently opens a new DB in the app', async () => {
    expect(run({ MCCTL_RUNTIME: 'docker-compose' }).status).toBe(1);
    expect(run({ DATABASE_URL: '' }).stderr).toMatch(/DATABASE_URL/);
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('DATABASE_URL', file);
    await expect(import('./db')).rejects.toThrow(/bootstrap/);
    expect(existsSync(file)).toBe(false);
  });
});
