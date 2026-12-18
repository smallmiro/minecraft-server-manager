import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AuditActionEnum, PlayerSessionCollectorService } from '@minecraft-docker/shared';
import { FakeContainerRuntime } from '@minecraft-docker/shared/testing';
import { config } from '../src/config/index.js';
import { subscribeAuditLogs, writeAuditLog } from '../src/services/audit-log-service.js';
import type { AuditLogEntry } from '../src/schemas/audit-log.js';
import { buildApp } from '../src/app.js';

describe('player connection audit logging', () => {
  let root: string;
  let app: FastifyInstance;
  const originalRoot = config.mcctlRoot;

  beforeEach(async () => {
    vi.stubEnv('AUDIT_AUTO_CLEANUP', 'false');
    root = await mkdtemp(join(tmpdir(), 'mcctl-player-audit-'));
    config.mcctlRoot = root;
    app = await buildApp();
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    config.mcctlRoot = originalRoot;
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it('publishes the same auto-generated identity and timestamp it persists', async () => {
    const notify = vi.fn<(entry: AuditLogEntry) => void>();
    const unsubscribe = subscribeAuditLogs(notify);
    try {
      await writeAuditLog({
        action: AuditActionEnum.SERVER_START,
        actor: 'api:admin',
        targetType: 'server',
        targetName: 'survival',
        details: null,
        status: 'success',
      });
      const persisted = await app.container.auditLogRepository().findAll();
      expect(notify).toHaveBeenCalledExactlyOnceWith(persisted[0]?.toJSON());
    } finally {
      unsubscribe();
    }
  });

  it('publishes persisted join/leave audit entries once and serves their detail and related logs', async () => {
    const notify = vi.fn<(entry: AuditLogEntry) => void>();
    const unsubscribe = subscribeAuditLogs(notify);
    try {
      const sessions = app.container.playerSessionUseCase();
      const lines = [
        '2026-12-01T08:00:00.000000000Z [08:00:00] [Server thread/INFO]: Steve joined the game',
        '2026-12-01T08:10:00.000000000Z [08:10:00] [Server thread/INFO]: Steve left the game',
      ];
      await sessions.ingestLogLines('survival', lines);
      await sessions.ingestLogLines('survival', lines);

      const { logs, total } = (await app.inject({
        method: 'GET', url: '/api/audit-logs?targetType=server&targetName=survival&actor=player%3ASteve',
      })).json() as { logs: AuditLogEntry[]; total: number };
      expect(total).toBe(2);
      expect(logs.map((entry) => entry.action)).toEqual(['player.leave', 'player.join']);
      expect(notify.mock.calls.map(([entry]) => entry)).toEqual([logs[1], logs[0]]);

      const join = logs[1]!;
      await writeAuditLog({
        ...join, action: AuditActionEnum.PLAYER_JOIN, timestamp: new Date(join.timestamp),
      });
      expect(notify).toHaveBeenCalledTimes(2);

      const detail = await app.inject({ method: 'GET', url: '/api/audit-logs/' + join.id });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({
        log: join,
        relatedLogs: { sameActor: [{ id: logs[0]?.id }], sameTarget: [{ id: logs[0]?.id }] },
      });
    } finally {
      unsubscribe();
    }
  });

  it('streams joins and final-drain disconnects alongside synthetic stops over SSE', async () => {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(address + '/api/audit-logs/stream', { signal: AbortSignal.timeout(4000) });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    try {
      const runtime = new FakeContainerRuntime([{
        name: 'mc-survival', status: 'running', role: 'server',
        logs: [
          '2026-12-01T08:00:00.000Z [08:00:00] [Server thread/INFO]: Steve joined the game',
          '2026-12-01T08:05:00.000Z [08:05:00] [Server thread/INFO]: Alex joined the game',
        ],
      }]);
      const collector = PlayerSessionCollectorService.forRuntime(app.container.playerSessionUseCase(), runtime, () => []);
      await collector.tick();
      await runtime.stop('mc-survival');
      runtime.workloads.get('mc-survival')!.logs!.push(
        '2026-12-01T08:10:00.000Z [08:10:00] [Server thread/INFO]: Steve left the game'
      );
      await collector.tick();
      await collector.tick();

      let received = '';
      let entries: AuditLogEntry[] = [];
      while (entries.length < 4) {
        const next = await reader.read();
        if (next.done) break;
        received += decoder.decode(next.value, { stream: true });
        entries = received.split('\n\n').slice(0, -1).flatMap((frame) => {
          const data = /^event: audit-log\ndata: (.+)$/.exec(frame)?.[1];
          return data ? [JSON.parse(data) as AuditLogEntry] : [];
        });
      }
      expect(entries).toMatchObject([
        { action: 'player.join', actor: 'player:Steve' },
        { action: 'player.join', actor: 'player:Alex' },
        { action: 'player.leave', actor: 'player:Steve', timestamp: '2026-12-01T08:10:00.000Z', details: { cause: 'disconnect' } },
        { action: 'player.leave', actor: 'player:Alex', details: { cause: 'server_stop' } },
      ]);
      expect(await app.container.auditLogRepository().count()).toBe(4);
    } finally {
      await reader.cancel().catch(() => {});
    }
  });

});
