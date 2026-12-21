import type Database from 'better-sqlite3';
import { LazySqlite } from './sqlite.js';
import type {
  AppliedPlayerSessionEvent,
  IPlayerSessionRepository,
  TimestampedPlayerSessionEvent,
  PlayerSessionSummary,
} from '../../application/ports/outbound/IPlayerSessionRepository.js';
import { PlayerSession } from '../../domain/entities/PlayerSession.js';

interface PlayerSessionRow {
  id: number;
  server_name: string;
  player_name: string;
  joined_at: string;
  left_at: string | null;
}

/**
 * SqlitePlayerSessionRepository
 * Implements IPlayerSessionRepository using SQLite database storage with
 * better-sqlite3 (#528, Phase 4). Follows the same raw-SQL pattern as
 * `SqliteAuditLogRepository`.
 */
export class SqlitePlayerSessionRepository implements IPlayerSessionRepository {
  private readonly sqlite: LazySqlite;

  /**
   * Create a new SqlitePlayerSessionRepository
   * @param dbPath - Path to the SQLite database file
   */
  constructor(dbPath: string) {
    this.sqlite = new LazySqlite(dbPath, (db) => this.migrate(db));
  }

  /** The database handle, opened with the shared settings on first use (#673). */
  private get db(): Database.Database {
    return this.sqlite.get();
  }

  private migrate(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS player_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_name TEXT NOT NULL,
        player_name TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        left_at TEXT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_player_sessions_server_player
        ON player_sessions(server_name, player_name COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS player_session_cursors (
        server_name TEXT PRIMARY KEY,
        last_ts TEXT NOT NULL
      );
    `);
  }

  async recordJoin(serverName: string, playerName: string, at: Date): Promise<void> {
    const db = this.db;
    db.transaction(() => this.insertJoin(db, serverName, playerName, at.toISOString())).immediate();
  }

  private insertJoin(db: Database.Database, serverName: string, playerName: string, at: string): void {
    // Close a dangling session when the corresponding leave was missed.
    db.prepare(
      `UPDATE player_sessions SET left_at = ?
       WHERE server_name = ? AND player_name = ? COLLATE NOCASE AND left_at IS NULL`
    ).run(at, serverName, playerName);
    db.prepare(
      `INSERT INTO player_sessions (server_name, player_name, joined_at, left_at)
       VALUES (?, ?, ?, NULL)`
    ).run(serverName, playerName, at);
  }

  async recordLeave(serverName: string, playerName: string, at: Date): Promise<PlayerSession | null> {
    return this.updateLeave(this.db, serverName, playerName, at.toISOString());
  }

  private updateLeave(
    db: Database.Database, serverName: string, playerName: string, at: string
  ): PlayerSession | null {
    const rows = db.prepare<[string, string, string, string], PlayerSessionRow>(
      `UPDATE player_sessions SET left_at = ?
       WHERE server_name = ? AND player_name = ? COLLATE NOCASE
         AND left_at IS NULL AND joined_at <= ?
       RETURNING *`
    ).all(at, serverName, playerName, at);
    const latest = rows.reduce<PlayerSessionRow | undefined>(
      (newest, row) => !newest || row.joined_at > newest.joined_at ? row : newest, undefined
    );
    return latest ? toPlayerSession(latest) : null;
  }

  async closeOpenSessions(serverName: string, at: Date): Promise<PlayerSession[]> {
    const timestamp = at.toISOString();
    return this.db.prepare<[string, string, string], PlayerSessionRow>(
      `UPDATE player_sessions SET left_at = ?
       WHERE server_name = ? AND left_at IS NULL AND joined_at <= ?
       RETURNING *`
    ).all(timestamp, serverName, timestamp).map(toPlayerSession);
  }

  async hasOpenSessions(serverName: string): Promise<boolean> {
    return this.db.prepare<[string]>(
      'SELECT 1 FROM player_sessions WHERE server_name = ? AND left_at IS NULL LIMIT 1'
    ).get(serverName) !== undefined;
  }

  async applyLogBatch(
    serverName: string,
    events: TimestampedPlayerSessionEvent[],
    latestCursor: string
  ): Promise<AppliedPlayerSessionEvent[]> {
    const db = this.db;
    // Acquire the SQLite write lock before reading the cursor so independent
    // CLI/API processes cannot both apply the same overlapping log batch.
    return db.transaction(() => {
      const stored = this.readCursor(db, serverName);
      // Legacy cursors consumed the whole millisecond.
      const cursor = stored?.replace(/(\.\d{3})Z$/, (_, millis: string) => millis + '999999Z');
      if (cursor && latestCursor <= cursor) return [];

      const applied: AppliedPlayerSessionEvent[] = [];
      for (const entry of events) {
        if (cursor && entry.cursor <= cursor) continue;
        const { event } = entry;
        let closedSession: PlayerSession | null = null;
        if (event.type === 'join') {
          this.insertJoin(db, serverName, event.playerName, event.at.toISOString());
        } else {
          closedSession = this.updateLeave(db, serverName, event.playerName, event.at.toISOString());
        }
        applied.push({ ...entry, closedSession });
      }
      this.writeCursor(db, serverName, latestCursor);
      return applied;
    }).immediate();
  }

  async listSessions(
    serverName: string,
    playerName: string,
    limit?: number
  ): Promise<PlayerSession[]> {
    let query = `SELECT * FROM player_sessions
                 WHERE server_name = ? AND player_name = ? COLLATE NOCASE
                 ORDER BY joined_at DESC`;
    const params: unknown[] = [serverName, playerName];
    if (limit !== undefined) {
      query += ' LIMIT ?';
      params.push(limit);
    }

    const rows = this.db.prepare<unknown[], PlayerSessionRow>(query).all(...params);
    return rows.map(toPlayerSession);
  }

  async getSummary(
    serverName: string,
    playerName: string,
    now: Date
  ): Promise<PlayerSessionSummary> {
    const rows = this.db
      .prepare<[string, string], PlayerSessionRow>(
        `SELECT * FROM player_sessions WHERE server_name = ? AND player_name = ? COLLATE NOCASE`
      )
      .all(serverName, playerName);

    if (rows.length === 0) {
      return { visitCount: 0, totalPlaytimeSeconds: 0, lastSeen: null };
    }

    let totalPlaytimeSeconds = 0;
    let lastSeen = -Infinity;
    for (const row of rows) {
      const joinedAt = new Date(row.joined_at).getTime();
      const end = row.left_at ? new Date(row.left_at).getTime() : now.getTime();
      totalPlaytimeSeconds += Math.max(0, Math.round((end - joinedAt) / 1000));
      if (end > lastSeen) lastSeen = end;
    }

    return {
      visitCount: rows.length,
      totalPlaytimeSeconds,
      lastSeen: new Date(lastSeen),
    };
  }

  async getCursor(serverName: string): Promise<Date | null> {
    const cursor = this.readCursor(this.db, serverName);
    return cursor ? new Date(cursor) : null;
  }

  private readCursor(db: Database.Database, serverName: string): string | undefined {
    return db.prepare<[string], { last_ts: string }>(
      'SELECT last_ts FROM player_session_cursors WHERE server_name = ?'
    ).get(serverName)?.last_ts;
  }

  async setCursor(serverName: string, at: Date): Promise<void> {
    this.writeCursor(this.db, serverName, at.toISOString());
  }

  private writeCursor(db: Database.Database, serverName: string, timestamp: string): void {
    db.prepare(
      `INSERT INTO player_session_cursors (server_name, last_ts) VALUES (?, ?)
       ON CONFLICT(server_name) DO UPDATE SET last_ts = excluded.last_ts`
    ).run(serverName, timestamp);
  }

  /** Close the database connection. */
  close(): void {
    this.sqlite.close();
  }
}

function toPlayerSession(row: PlayerSessionRow): PlayerSession {
  return PlayerSession.create({
    id: row.id,
    serverName: row.server_name,
    playerName: row.player_name,
    joinedAt: new Date(row.joined_at),
    leftAt: row.left_at ? new Date(row.left_at) : null,
  });
}
