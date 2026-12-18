import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IPlayerSessionUseCase } from '@minecraft-docker/shared';
import { FakeContainerRuntime } from '@minecraft-docker/shared/testing';
import { PlayerSessionCollectorService, runtimeLogFetcher } from '../src/services/player-session-collector.js';

function createMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: vi.fn().mockReturnThis(),
    level: 'info',
    silent: vi.fn(),
  } as any;
}

function createMockSessions() {
  return {
    ingestLogLines: vi.fn().mockResolvedValue(undefined),
    markServerStopped: vi.fn().mockResolvedValue(undefined),
    hasOpenSessions: vi.fn().mockResolvedValue(false),
    getSessionHistory: vi.fn(),
    getCursor: vi.fn().mockResolvedValue(null),
  } satisfies IPlayerSessionUseCase;
}

describe('PlayerSessionCollectorService', () => {
  let sessions: ReturnType<typeof createMockSessions>;
  let logger: ReturnType<typeof createMockLogger>;
  let listServers: ReturnType<typeof vi.fn>;
  let getStatus: ReturnType<typeof vi.fn>;
  let fetchLogs: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessions = createMockSessions();
    logger = createMockLogger();
    listServers = vi.fn().mockReturnValue(['alpha']);
    getStatus = vi.fn().mockReturnValue('running');
    fetchLogs = vi.fn().mockResolvedValue(['2026-01-01T00:00:00.000000000Z [00:00:00] [Server thread/INFO]: Notch joined the game']);
  });

  function createService() {
    return new PlayerSessionCollectorService(
      sessions,
      listServers,
      getStatus,
      fetchLogs,
      logger
    );
  }

  it('fetches logs since "24h" on first run (no cursor) and ingests them', async () => {
    const service = createService();
    await service.tick();

    expect(fetchLogs).toHaveBeenCalledWith('mc-alpha', '24h');
    expect(sessions.ingestLogLines).toHaveBeenCalledWith('alpha', [
      '2026-01-01T00:00:00.000000000Z [00:00:00] [Server thread/INFO]: Notch joined the game',
    ]);
  });

  it('awaits async server lists and statuses (#672)', async () => {
    listServers.mockResolvedValue(['alpha']);
    getStatus.mockResolvedValue('exited');
    await createService().tick();
    expect(sessions.markServerStopped).toHaveBeenCalledWith('alpha', expect.any(Date));
    expect(fetchLogs).not.toHaveBeenCalled();
  });

  it('skips a pass with a warning when the server list fails, e.g. a docker timeout (#672)', async () => {
    listServers.mockRejectedValue(new Error('docker ps did not answer'));
    await expect(createService().tick()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
    expect(fetchLogs).not.toHaveBeenCalled();
  });

  it('fetches logs since the stored cursor ISO string when one exists', async () => {
    const cursor = new Date('2026-01-01T00:00:00.000Z');
    sessions.getCursor.mockResolvedValue(cursor);
    const service = createService();

    await service.tick();

    expect(fetchLogs).toHaveBeenCalledWith('mc-alpha', cursor.toISOString());
  });

  it('marks the server stopped and skips log fetching when not running', async () => {
    getStatus.mockReturnValue('exited');
    const service = createService();

    await service.tick();

    expect(fetchLogs).not.toHaveBeenCalled();
    expect(sessions.markServerStopped).toHaveBeenCalledWith('alpha', expect.any(Date));
    expect(sessions.ingestLogLines).not.toHaveBeenCalled();
  });

  it('drains the final log batch before closing sessions, once after running', async () => {
    const service = createService();
    await service.tick();
    getStatus.mockResolvedValue('exited');
    fetchLogs.mockResolvedValue(['final leave']);

    await service.tick();
    await service.tick();

    expect(fetchLogs).toHaveBeenCalledTimes(2);
    expect(sessions.ingestLogLines).toHaveBeenLastCalledWith('alpha', ['final leave']);
    expect(sessions.ingestLogLines.mock.invocationCallOrder[1]).toBeLessThan(
      sessions.markServerStopped.mock.invocationCallOrder[0]!
    );
  });

  it('drains an already exited container with open sessions after restart', async () => {
    getStatus.mockResolvedValue('exited');
    sessions.hasOpenSessions.mockResolvedValueOnce(true);

    await createService().tick();

    expect(fetchLogs).toHaveBeenCalledOnce();
    expect(sessions.ingestLogLines).toHaveBeenCalledOnce();
    expect(sessions.markServerStopped).toHaveBeenCalledOnce();
  });

  it('closes sessions for a removed container without attempting to read its logs', async () => {
    getStatus.mockResolvedValue('not_found');
    sessions.hasOpenSessions.mockResolvedValue(true);

    await createService().tick();

    expect(fetchLogs).not.toHaveBeenCalled();
    expect(sessions.markServerStopped).toHaveBeenCalledWith('alpha', expect.any(Date));
  });

  it('closes sessions when a previously running server disappears from discovery', async () => {
    const service = createService();
    await service.tick();
    listServers.mockResolvedValue([]);
    getStatus.mockResolvedValue('not_found');

    await service.tick();
    await service.tick();

    expect(fetchLogs).toHaveBeenCalledOnce();
    expect(sessions.markServerStopped).toHaveBeenCalledOnce();
    expect(sessions.markServerStopped).toHaveBeenCalledWith('alpha', expect.any(Date));
  });

  it('retries a failed final log read before closing sessions', async () => {
    getStatus.mockResolvedValue('exited');
    sessions.hasOpenSessions.mockResolvedValue(true);
    fetchLogs.mockRejectedValueOnce(new Error('read failed'));
    const service = createService();

    await service.tick();
    expect(sessions.markServerStopped).not.toHaveBeenCalled();

    await service.tick();
    expect(sessions.ingestLogLines).toHaveBeenCalledOnce();
    expect(sessions.markServerStopped).toHaveBeenCalledOnce();
  });

  it('continues collecting other servers when one server errors', async () => {
    listServers.mockReturnValue(['alpha', 'beta']);
    getStatus.mockImplementation((container: string) =>
      container === 'mc-alpha' ? 'running' : 'running'
    );
    fetchLogs.mockImplementation(async (container: string) => {
      if (container === 'mc-alpha') throw new Error('docker logs failed');
      return [];
    });
    const service = createService();

    await service.tick();

    expect(logger.warn).toHaveBeenCalled();
    expect(sessions.ingestLogLines).toHaveBeenCalledWith('beta', []);
  });

  it('skips a tick when the previous tick is still running (re-entrancy guard)', async () => {
    let resolveFirstFetch: (lines: string[]) => void = () => {};
    fetchLogs.mockImplementationOnce(
      () => new Promise<string[]>((resolve) => (resolveFirstFetch = resolve))
    );
    const service = createService();

    const firstTick = service.tick();
    // Let the first tick reach (and call) fetchLogs before the second tick is issued.
    await vi.waitFor(() => expect(fetchLogs).toHaveBeenCalledTimes(1));
    const secondTick = service.tick();
    resolveFirstFetch([]);
    await Promise.all([firstTick, secondTick]);

    expect(fetchLogs).toHaveBeenCalledTimes(1);
  });

  it('allows the next tick to run once the previous one finished', async () => {
    const service = createService();

    await service.tick();
    await service.tick();

    expect(fetchLogs).toHaveBeenCalledTimes(2);
  });

  it('start() schedules tick() on an interval and stop() clears it', () => {
    vi.useFakeTimers();
    try {
      const service = createService();
      service.start();
      expect(fetchLogs).not.toHaveBeenCalled();

      vi.advanceTimersByTime(30_000);
      // tick() lists the servers before its first await, so no microtask flush is needed.
      expect(listServers).toHaveBeenCalled();

      service.stop();
      listServers.mockClear();
      vi.advanceTimersByTime(60_000);
      expect(listServers).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('runtimeLogFetcher (#875)', () => {
  it('reads the logs through the runtime port, bounded with tail so a large since window cannot exceed maxBuffer', async () => {
    const runtime = new FakeContainerRuntime([
      { name: 'mc-alpha', status: 'running', role: 'server', logs: ['line 1', 'line 2'] },
    ]);
    const readLogs = vi.spyOn(runtime, 'readLogs');

    const lines = await runtimeLogFetcher(runtime)('mc-alpha', '24h');

    expect(readLogs).toHaveBeenCalledWith('mc-alpha', { since: '24h', tail: 10_000 });
    expect(lines).toEqual(['line 1', 'line 2']);
  });
});
