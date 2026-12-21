// Run in the console initContainer with its private SQLite claim mounted.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import Database from 'better-sqlite3';
import schemaSql from './console-schema.cjs';

class BootstrapError extends Error {}

function readSecret(name) {
  const dir = process.env.MCCTL_BOOTSTRAP_DIR;
  if (dir && isAbsolute(dir)) {
    try {
      return readFileSync(join(dir, name), 'utf8').replace(/\r?\n$/, '');
    } catch {
      // Do not print file paths or native errors.
    }
  }
  throw new BootstrapError(`Check the mounted admin Secret and its ${name} file.`);
}

async function credentials() {
  const email = readSecret('email').trim().toLowerCase();
  const password = readSecret('password');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BootstrapError('Invalid admin email in Secret.');
  }
  if (password.length < 8 || password.length > 128 || !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) || !/[0-9]/.test(password) || /[\r\n]/.test(password)) {
    throw new BootstrapError('Admin password must have 8–128 characters including uppercase, lowercase and a digit.');
  }
  return { email, hash: await hashPassword(password) };
}

function hasAdmin(db) {
  // One snapshot distinguishes an empty store from one with a missing administrator.
  const row = db.prepare("SELECT max(role = 'admin') AS present FROM users").get();
  if (row.present === 0) {
    throw new BootstrapError('Existing console users have no administrator. Restore the console database.');
  }
  return row.present === 1;
}

async function initialize() {
  const file = process.env.DATABASE_URL;
  if (process.env.MCCTL_RUNTIME !== 'kubernetes' || !file || !isAbsolute(file)) {
    throw new BootstrapError('Set MCCTL_RUNTIME=kubernetes and an absolute DATABASE_URL on the console claim.');
  }
  process.umask(0o077);
  const db = new Database(file);
  try {
    db.exec(schemaSql);
    if (hasAdmin(db)) return false;
    const { email, hash } = await credentials();
    // Hash outside the write lock and check again in case another initializer won.
    return db.transaction(() => {
      if (hasAdmin(db)) return false;
      const id = randomUUID();
      const now = Math.floor(Date.now() / 1000);
      db.prepare(`INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
                  VALUES (?, 'Administrator', ?, 1, 'admin', ?, ?)`).run(id, email, now, now);
      db.prepare(`INSERT INTO accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
                  VALUES (?, ?, 'credential', ?, ?, ?, ?)`).run(randomUUID(), id, id, hash, now, now);
      return true;
    }).immediate();
  } finally {
    db.close();
  }
}

try {
  console.log(await initialize() ? 'Console administrator created.' : 'Console administrator already present.');
} catch (error) {
  const reason = error instanceof BootstrapError ? error.message : 'Check console claim permissions and database health.';
  console.error('Console bootstrap failed.', reason);
  process.exitCode = 1;
}
