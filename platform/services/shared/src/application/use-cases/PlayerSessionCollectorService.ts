import type { ContainerStatus } from '../../types/index.js';
import type { IPlayerSessionUseCase } from '../ports/inbound/IPlayerSessionUseCase.js';
import type { IContainerRuntimePort } from '../ports/outbound/IContainerRuntimePort.js';

/** Collection interval (#528, Phase 4). */
export const COLLECTOR_TICK_INTERVAL_MS = 30_000;
// Fixed 24h lookback on first run (no cursor) instead of resolving the
// container's actual start time via a second `docker inspect` call per server.
const INITIAL_LOOKBACK = '24h';

/** Fetches `docker logs --timestamps` lines for a container. Injectable for tests. */
export type LogFetcher = (container: string, since: string) => Promise<string[]>;

/** Minimal logger contract compatible with Fastify/Pino loggers without framework coupling. */
export interface PlayerSessionCollectorLogger {
  warn(obj: unknown, msg?: string): void;
}

// Caps each fetch's line count regardless of how wide `--since` is (e.g. the
// 24h initial-lookback), so a chatty server can never produce more output
// than maxBuffer and stall its collection tick forever.
const MAX_TAIL_LINES = 10_000;

/** Ensure container name has the `mc-` prefix. */
function toContainerName(serverName: string): string {
  return serverName.startsWith('mc-') ? serverName : `mc-${serverName}`;
}

/** A LogFetcher over the runtime port's readLogs (#875), capped at MAX_TAIL_LINES per fetch. */
export function runtimeLogFetcher(runtime: IContainerRuntimePort): LogFetcher {
  return (container, since) => runtime.readLogs(container, { since, tail: MAX_TAIL_LINES });
}

/**
 * Background / on-demand collector that feeds each defined server's log lines
 * into `IPlayerSessionUseCase.ingestLogLines`, and closes any open sessions
 * when a server isn't running (#528, Phase 4).
 *
 * All I/O is injected so `tick()` is unit-testable without Docker.
 */
export class PlayerSessionCollectorService {
  private timer: ReturnType<typeof setInterval> | undefined;
  private inFlight = false;

  constructor(
    private readonly sessions: IPlayerSessionUseCase,
    private readonly listServerNames: () => string[] | Promise<string[]>,
    private readonly getStatus: (container: string) => ContainerStatus | Promise<ContainerStatus>,
    private readonly fetchLogs: LogFetcher,
    private readonly logger?: PlayerSessionCollectorLogger
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, COLLECTOR_TICK_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * One collection pass across every defined server. Skips the pass entirely
   * if a previous tick is still in flight (e.g. a slow `docker logs` call),
   * so ticks never pile up concurrently against the same server.
   */
  async tick(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      for (const serverName of await this.listServerNames()) {
        try {
          await this.collectServer(serverName);
        } catch (error) {
          this.logger?.warn(error, `Player session collection failed for server '${serverName}'`);
        }
      }
    } catch (error) {
      // The server list itself failed (e.g. docker timed out): skip this pass
      this.logger?.warn(error, 'Player session collection could not list servers');
    } finally {
      this.inFlight = false;
    }
  }

  private async collectServer(serverName: string): Promise<void> {
    const container = toContainerName(serverName);

    if ((await this.getStatus(container)) !== 'running') {
      await this.sessions.markServerStopped(serverName, new Date());
      return;
    }

    const cursor = await this.sessions.getCursor(serverName);
    const since = cursor ? cursor.toISOString() : INITIAL_LOOKBACK;
    const lines = await this.fetchLogs(container, since);
    await this.sessions.ingestLogLines(serverName, lines);
  }
}
