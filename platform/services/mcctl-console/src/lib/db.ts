import schemaSql from '../../bin/console-schema.cjs';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import path from 'path';
import { mkdirSync, existsSync } from 'fs';
import { applySqliteSettings } from '@minecraft-docker/shared/utils';

const cluster = process.env.MCCTL_RUNTIME === 'kubernetes';

/**
 * Get the database file path from environment or default location
 * Priority: DATABASE_URL > MCCTL_ROOT/data/mcctl.db > cwd/data/mcctl.db
 */
export function getDatabasePath(): string {
  if (cluster) {
    const file = process.env.DATABASE_URL;
    if (!file || !path.isAbsolute(file) || !existsSync(file)) {
      throw new Error('Run the console bootstrap with an absolute DATABASE_URL on the console claim.');
    }
    return file;
  }

  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  // Use MCCTL_ROOT if available (set by ecosystem.config.cjs via PM2)
  const rootDir = process.env.MCCTL_ROOT || process.cwd();
  const dataDir = path.join(rootDir, 'data');
  return path.join(dataDir, 'mcctl.db');
}

/**
 * Ensure the database directory exists
 */
function ensureDbDirectory(dbPath: string): void {
  if (dbPath === ':memory:') return;

  const dir = path.dirname(dbPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

// next build imports this module from parallel workers. Sharing one file there fails with SQLITE_BUSY (#1109).
const dbPath = process.env.NEXT_PHASE === 'phase-production-build' ? ':memory:' : getDatabasePath();
ensureDbDirectory(dbPath);

/**
 * SQLite database instance (better-sqlite3)
 */
export const sqlite = new Database(dbPath, { fileMustExist: cluster });
if (cluster && !sqlite.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
  sqlite.close();
  throw new Error('Console bootstrap is incomplete. Check the initContainer logs.');
}

// Same busy_timeout, WAL and synchronous settings as the API and CLI (#673)
applySqliteSettings(sqlite);
sqlite.pragma('foreign_keys = ON');

// Auto-create tables if they don't exist (e.g. first run or DB file recreated)
sqlite.exec(schemaSql);

// Databases created before better-auth 1.7 lack the admin plugin's session column (#910)
const sessionColumns = sqlite.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
if (!sessionColumns.some((c) => c.name === 'impersonated_by')) {
  sqlite.exec('ALTER TABLE sessions ADD COLUMN impersonated_by TEXT');
}

/**
 * Drizzle ORM instance with schema
 */
export const db = drizzle(sqlite, { schema });

export type DB = typeof db;
