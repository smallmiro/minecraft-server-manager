import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlitePlayerSessionRepository } from '../src/infrastructure/adapters/SqlitePlayerSessionRepository.js';
import { SqliteAuditLogRepository } from '../src/infrastructure/adapters/SqliteAuditLogRepository.js';
import type { AuditLogData } from '../src/domain/entities/AuditLog.js';
import { PlayerSessionUseCase } from '../src/application/use-cases/PlayerSessionUseCase.js';
import { PlayerSession } from '../src/domain/entities/PlayerSession.js';
import type {
  IPlayerSessionRepository,
  PlayerSessionSummary,
} from '../src/application/ports/outbound/IPlayerSessionRepository.js';

function makeRepo(overrides: Partial<IPlayerSessionRepository> = {}): IPlayerSessionRepository {
  return {
    applyLogBatch: vi.fn().mockResolvedValue([]),
    hasOpenSessions: vi.fn().mockResolvedValue(false),
    recordJoin: vi.fn().mockResolvedValue(undefined),
    recordLeave: vi.fn().mockResolvedValue(null),
    closeOpenSessions: vi.fn().mockResolvedValue([]),
    listSessions: vi.fn().mockResolvedValue([]),
    getSummary: vi
      .fn()
      .mockResolvedValue({ visitCount: 0, totalPlaytimeSeconds: 0, lastSeen: null }),
    getCursor: vi.fn().mockResolvedValue(null),
    setCursor: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const JOIN_LINE =
  '2026-09-27T08:00:00.000000000Z [08:00:00] [Server thread/INFO]: Steve joined the game';
const LEAVE_LINE =
  '2026-09-27T08:10:00.000000000Z [08:10:00] [Server thread/INFO]: Steve left the game';

describe('PlayerSessionUseCase', () => {
  describe('ingestLogLines', () => {
    let root: string;
    let sessions: SqlitePlayerSessionRepository;
    let audit: SqliteAuditLogRepository;

    beforeEach(async () => {
      vi.stubEnv('AUDIT_AUTO_CLEANUP', 'false');
      root = await mkdtemp(join(tmpdir(), 'session-audit-'));
      sessions = new SqlitePlayerSessionRepository(join(root, 'players.db'));
      audit = new SqliteAuditLogRepository(join(root, 'audit.db'));
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      sessions.close();
      audit.close();
      await rm(root, { recursive: true, force: true });
    });

    it('stores audit actions with log timestamps, player actor and matched session duration', async () => {
      const useCase = new PlayerSessionUseCase(sessions, audit);
      await useCase.ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]);

      const entries = (await audit.findAll()).map((log) => log.toJSON());
      expect(entries).toMatchObject([
        {
          action: 'player.leave', actor: 'player:Steve', targetType: 'server', targetName: 'survival',
          details: { player: 'Steve', cause: 'disconnect', joinedAt: '2026-09-27T08:00:00.000Z', durationSeconds: 600 },
          timestamp: '2026-09-27T08:10:00.000Z', status: 'success', errorMessage: null,
        },
        {
          action: 'player.join', actor: 'player:Steve', targetType: 'server', targetName: 'survival',
          details: { player: 'Steve' }, timestamp: '2026-09-27T08:00:00.000Z',
          status: 'success', errorMessage: null,
        },
      ]);
      expect(entries[0]?.id).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      expect(await useCase.getCursor('survival')).toEqual(new Date('2026-09-27T08:10:00Z'));
    });

    it('records an unmatched leave without inventing session metadata', async () => {
      const useCase = new PlayerSessionUseCase(sessions, audit);
      await useCase.ingestLogLines('survival', [LEAVE_LINE]);

      expect((await audit.findAll()).map((entry) => entry.details)).toEqual([
        { player: 'Steve', cause: 'disconnect' },
      ]);
    });

    it('emits a synthetic leave once per open session with stop time and duration', async () => {
      const useCase = new PlayerSessionUseCase(sessions, audit);
      await useCase.ingestLogLines('survival', [JOIN_LINE]);
      await useCase.markServerStopped('survival', new Date('2026-09-27T08:15:00Z'));
      await useCase.markServerStopped('survival', new Date('2026-09-27T08:20:00Z'));

      expect((await audit.findAll()).map((entry) => entry.toJSON())).toMatchObject([
        {
          action: 'player.leave', actor: 'player:Steve', timestamp: '2026-09-27T08:15:00.000Z',
          details: { player: 'Steve', cause: 'server_stop', joinedAt: '2026-09-27T08:00:00.000Z', durationSeconds: 900 },
        },
        { action: 'player.join' },
      ]);
    });

    it('does not duplicate overlapping batches from separate connections or after restart', async () => {
      const otherSessions = new SqlitePlayerSessionRepository(join(root, 'players.db'));
      const otherAudit = new SqliteAuditLogRepository(join(root, 'audit.db'));
      try {
        const cli = new PlayerSessionUseCase(sessions, audit);
        const api = new PlayerSessionUseCase(otherSessions, otherAudit);
        await Promise.all([
          cli.ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]),
          api.ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]),
        ]);
        await new PlayerSessionUseCase(otherSessions, otherAudit).ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]);
        expect(await audit.count()).toBe(2);
        expect(await sessions.listSessions('survival', 'Steve')).toHaveLength(1);
      } finally {
        otherSessions.close();
        otherAudit.close();
      }
    });

    it('generates the same event IDs when replayed with a different player-name case', async () => {
      const entries: AuditLogData[] = [];
      const sink = { log: async (entry: AuditLogData) => { entries.push(entry); } };
      const freshSessions = new SqlitePlayerSessionRepository(join(root, 'fresh-players.db'));
      try {
        await new PlayerSessionUseCase(sessions, sink).ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]);
        await new PlayerSessionUseCase(freshSessions, sink).ingestLogLines('survival', [
          JOIN_LINE.replace('Steve', 'STEVE'), LEAVE_LINE.replace('Steve', 'STEVE'),
        ]);
        expect(entries).toHaveLength(4);
        expect(entries[0]?.id).toBe(entries[2]?.id);
        expect(entries[1]?.id).toBe(entries[3]?.id);
        expect(entries[0]?.id).not.toBe(entries[1]?.id);
      } finally {
        freshSessions.close();
      }
    });

    it('keeps sessions and advances the cursor when audit.db cannot be opened', async () => {
      const unavailable = new SqliteAuditLogRepository(root);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const useCase = new PlayerSessionUseCase(sessions, unavailable);
        await expect(useCase.ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE])).resolves.toBeUndefined();
        expect(await useCase.getCursor('survival')).toEqual(new Date('2026-09-27T08:10:00Z'));
        expect((await sessions.listSessions('survival', 'Steve'))[0]?.leftAt).toEqual(new Date('2026-09-27T08:10:00Z'));
      } finally {
        warn.mockRestore();
        unavailable.close();
      }
    });

    it('stops retrying a locked audit store for the current batch and keeps its session changes', async () => {
      const log = vi.fn().mockRejectedValue(Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const useCase = new PlayerSessionUseCase(sessions, { log });
        await useCase.ingestLogLines('survival', [JOIN_LINE, LEAVE_LINE]);
        expect(log).toHaveBeenCalledOnce();
        expect(await useCase.getCursor('survival')).toEqual(new Date('2026-09-27T08:10:00Z'));
        expect((await sessions.listSessions('survival', 'Steve'))[0]?.leftAt).toEqual(new Date('2026-09-27T08:10:00Z'));
      } finally {
        warn.mockRestore();
      }
    });

    it('advances through unrelated lines without skipping later lines in the same millisecond', async () => {
      const useCase = new PlayerSessionUseCase(sessions, audit);
      const idle = '2026-09-27T08:00:00.000000001Z [08:00:00] [Server thread/INFO]: Done';
      const later = JOIN_LINE.replace('.000000000Z', '.000000002Z');
      await useCase.ingestLogLines('survival', [idle]);
      expect(await useCase.getCursor('survival')).toEqual(new Date('2026-09-27T08:00:00Z'));
      await useCase.ingestLogLines('survival', [later]);
      await useCase.ingestLogLines('survival', [idle, later]);
      expect(await audit.count()).toBe(1);
      expect(await sessions.listSessions('survival', 'Steve')).toHaveLength(1);
    });
  });

  describe('getCursor', () => {
    it('delegates to the repository', async () => {
      const cursor = new Date('2026-09-27T08:00:00.000Z');
      const repo = makeRepo({ getCursor: vi.fn().mockResolvedValue(cursor) });
      const useCase = new PlayerSessionUseCase(repo);

      await expect(useCase.getCursor('myserver')).resolves.toBe(cursor);
      expect(repo.getCursor).toHaveBeenCalledWith('myserver');
    });
  });

  describe('markServerStopped', () => {
    it('delegates to closeOpenSessions', async () => {
      const repo = makeRepo();
      const useCase = new PlayerSessionUseCase(repo);
      const at = new Date('2026-09-27T09:00:00.000Z');

      await useCase.markServerStopped('myserver', at);

      expect(repo.closeOpenSessions).toHaveBeenCalledWith('myserver', at);
    });
  });

  describe('getSessionHistory', () => {
    it('combines summary + recent sessions', async () => {
      const summary: PlayerSessionSummary = {
        visitCount: 2,
        totalPlaytimeSeconds: 900,
        lastSeen: new Date('2026-09-27T08:10:00.000Z'),
      };
      const recent = [
        PlayerSession.create({
          id: 1,
          serverName: 'myserver',
          playerName: 'Steve',
          joinedAt: new Date('2026-09-27T08:00:00.000Z'),
          leftAt: new Date('2026-09-27T08:10:00.000Z'),
        }),
      ];
      const repo = makeRepo({
        getSummary: vi.fn().mockResolvedValue(summary),
        listSessions: vi.fn().mockResolvedValue(recent),
      });
      const useCase = new PlayerSessionUseCase(repo);
      const now = new Date('2026-09-27T09:00:00.000Z');

      const history = await useCase.getSessionHistory('myserver', 'Steve', now, 20);

      expect(repo.getSummary).toHaveBeenCalledWith('myserver', 'Steve', now);
      expect(repo.listSessions).toHaveBeenCalledWith('myserver', 'Steve', 20);
      expect(history).toEqual({ ...summary, recent });
    });

    it('defaults limit to 20', async () => {
      const repo = makeRepo();
      const useCase = new PlayerSessionUseCase(repo);

      await useCase.getSessionHistory('myserver', 'Steve', new Date());

      expect(repo.listSessions).toHaveBeenCalledWith('myserver', 'Steve', 20);
    });
  });
});
