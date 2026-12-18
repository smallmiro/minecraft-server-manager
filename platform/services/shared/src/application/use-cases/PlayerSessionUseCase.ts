import { createHash } from 'node:crypto';
import type {
  IPlayerSessionUseCase,
  SessionHistory,
} from '../ports/inbound/IPlayerSessionUseCase.js';
import type {
  IPlayerSessionRepository,
  TimestampedPlayerSessionEvent,
} from '../ports/outbound/IPlayerSessionRepository.js';
import type { IAuditLogPort } from '../ports/outbound/IAuditLogPort.js';
import type { PlayerSession } from '../../domain/entities/PlayerSession.js';
import { AuditActionEnum } from '../../domain/value-objects/AuditAction.js';
import {
  parseDockerLogCursor,
  parsePlayerSessionEvent,
} from '../../domain/value-objects/PlayerSessionEvent.js';

const DEFAULT_RECENT_LIMIT = 20;

/** Collects connection history and emits best-effort audit logs for applied events. */
export class PlayerSessionUseCase implements IPlayerSessionUseCase {
  constructor(
    private readonly sessions: IPlayerSessionRepository,
    private readonly audit?: Pick<IAuditLogPort, 'log'>
  ) {}

  async ingestLogLines(serverName: string, lines: string[]): Promise<void> {
    let latestCursor: string | undefined;
    const events: TimestampedPlayerSessionEvent[] = [];

    for (const line of lines) {
      const cursor = parseDockerLogCursor(line);
      if (!cursor) continue;
      // Even unrelated lines move the cursor so idle servers do not replay their logs.
      if (!latestCursor || cursor > latestCursor) latestCursor = cursor;
      const event = parsePlayerSessionEvent(line);
      if (event) events.push({ event, cursor });
    }

    if (!latestCursor) return;

    const applied = await this.sessions.applyLogBatch(serverName, events, latestCursor);
    for (const { event, closedSession } of applied) {
      const action = event.type === 'join' ? AuditActionEnum.PLAYER_JOIN : AuditActionEnum.PLAYER_LEAVE;
      const cause = event.type === 'leave' ? 'disconnect' : undefined;
      const logged = await this.auditConnection(action, serverName, event.playerName, event.at, cause, closedSession);
      if (!logged) break;
    }
  }

  async markServerStopped(serverName: string, at: Date): Promise<void> {
    const closed = await this.sessions.closeOpenSessions(serverName, at);
    for (const session of closed) {
      const logged = await this.auditConnection(
        AuditActionEnum.PLAYER_LEAVE, serverName, session.playerName, at, 'server_stop', session
      );
      if (!logged) break;
    }
  }

  async hasOpenSessions(serverName: string): Promise<boolean> {
    return this.sessions.hasOpenSessions(serverName);
  }

  private async auditConnection(
    action: AuditActionEnum.PLAYER_JOIN | AuditActionEnum.PLAYER_LEAVE,
    serverName: string,
    player: string,
    timestamp: Date,
    cause?: 'disconnect' | 'server_stop',
    session?: PlayerSession | null
  ): Promise<boolean> {
    if (!this.audit) return true;

    const identity = [action, serverName, player.toLowerCase(), timestamp.toISOString()];
    if (cause === 'server_stop' && session) {
      identity[3] = session.joinedAt.toISOString();
      identity.push(cause);
    }

    const details: Record<string, unknown> = { player };
    if (cause) details.cause = cause;
    if (session) {
      details.joinedAt = session.joinedAt.toISOString();
      details.durationSeconds = session.durationSeconds(timestamp);
    }

    try {
      await this.audit.log({
        id: connectionAuditId(identity),
        action,
        actor: `player:${player}`,
        targetType: 'server',
        targetName: serverName,
        details,
        status: 'success',
        errorMessage: null,
        timestamp,
      });
      return true;
    } catch (error) {
      // Session changes and the cursor are already committed. Avoid waiting on
      // an unavailable audit store for every remaining event in this batch.
      console.warn('Player connection audit log write failed:', error);
      return false;
    }
  }

  async getCursor(serverName: string): Promise<Date | null> {
    return this.sessions.getCursor(serverName);
  }

  async getSessionHistory(
    serverName: string,
    playerName: string,
    now: Date,
    limit: number = DEFAULT_RECENT_LIMIT
  ): Promise<SessionHistory> {
    const summary = await this.sessions.getSummary(serverName, playerName, now);
    const recent = await this.sessions.listSessions(serverName, playerName, limit);
    return { ...summary, recent };
  }
}

function connectionAuditId(identity: string[]): string {
  const hash = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  // RFC 9562 version 8 accommodates application-defined, hash-derived IDs.
  const variant = ((parseInt(hash[16]!, 16) & 3) | 8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
