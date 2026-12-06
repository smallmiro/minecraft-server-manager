import { ServerSpecError } from '../../domain/server-spec/ServerSpecDocument.js';
import {
  MIN_PROXY_PROTOCOL_ROUTER_VERSION,
  PROXY_PROTOCOL_LABEL,
  proxyProtocolRouterProblem,
  proxyProtocolTypeMessage,
  supportsProxyProtocol,
} from '../../domain/server-spec/proxyProtocol.js';
import type { IServerSpecRepository } from '../ports/outbound/IServerSpecRepository.js';
import type { IRouterStatusPort } from '../ports/outbound/IRouterStatusPort.js';
import type { IContainerRuntimePort } from '../ports/outbound/IContainerRuntimePort.js';
import type { ContainerStatus } from '../../types/index.js';
import { updateServerSpec } from './updateServerSpec.js';

export type ProxyProtocolErrorCode = 'router_too_old' | 'router_version_unknown' | 'paper_global_failed';

/** setServerProxyProtocol failures other than ServerSpecError (#901). */
export class ProxyProtocolError extends Error {
  constructor(
    readonly code: ProxyProtocolErrorCode,
    message: string,
    readonly server: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'ProxyProtocolError';
  }
}

/** What setServerProxyProtocol reads and writes. `serverProxyProtocolDeps` wires the real ones. */
export interface ServerProxyProtocolDeps {
  specRepo: IServerSpecRepository;
  /** The running router (its image is checked when enabling) and the server container's labels. */
  router: Pick<IRouterStatusPort, 'inspectRouterAsync' | 'getLabelsAsync'>;
  /** The server container: its status, and a recreate when it is stopped with the old label. */
  runtime: Pick<IContainerRuntimePort, 'getStatusAsync' | 'recreate'>;
  /** The mc-router image the platform docker-compose.yml configures; undefined when not found. */
  readConfiguredRouterImage(): Promise<string | undefined>;
  /** Absolute path of the server's paper-global.yml. */
  paperGlobalPath(server: string): string;
  /** That file's content with proxies.proxy-protocol set, undefined when unchanged; writes nothing, throws when it cannot be updated. */
  preparePaperGlobalProxyProtocol(file: string, enabled: boolean): Promise<string | undefined>;
  /** Write that content to that file. */
  writePaperGlobal(file: string, content: string): Promise<void>;
}

export interface ServerProxyProtocolResult {
  server: string;
  enabled: boolean;
  /** server.yaml (and the files rendered from it) or paper-global.yml changed. */
  changed: boolean;
  paperGlobalPath: string;
  /** A stopped container with the old label was recreated (created, not started). */
  recreated: boolean;
  /**
   * The container still has to be recreated by the user (mcctl stop <s> &&
   * mcctl start <s>; a restart keeps the old label and env): it is running
   * with the old label, or it is stopped and the automatic recreate failed
   * or its status could not be read (see recreateWarning).
   */
  recreateRequired: boolean;
  /** Why the container could not be checked or recreated; the files are written regardless. */
  recreateWarning?: string;
}

const LIVE: readonly ContainerStatus[] = ['running', 'restarting', 'paused'];
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const staleStart = (server: string) =>
  `mcctl start ${server} will apply the change, but an auto-scale wake or docker start before that would start it with the old route`;

/**
 * Bring the container in line with the spec just written: nothing when there
 * is none yet or its label already matches, leave a live one to the user,
 * recreate a stopped one. Never throws: the files are already written.
 */
async function syncContainer(
  deps: ServerProxyProtocolDeps,
  server: string,
  enabled: boolean
): Promise<Pick<ServerProxyProtocolResult, 'recreated' | 'recreateRequired' | 'recreateWarning'>> {
  let status: ContainerStatus;
  try {
    status = await deps.runtime.getStatusAsync(server);
  } catch (error) {
    return {
      recreated: false,
      recreateRequired: true,
      recreateWarning:
        `Could not check the container of '${server}' (${reasonOf(error)}). If it is running, run ` +
        `mcctl stop ${server} && mcctl start ${server}; if it is stopped, ${staleStart(server)}`,
    };
  }
  if (status === 'not_found' || status === 'not_created') return { recreated: false, recreateRequired: false };

  // A server container always carries mc-router/io.mcctl labels; none means unreadable, so treat it as a mismatch.
  const labels = await deps.router.getLabelsAsync(server).catch(() => ({}) as Record<string, string>);
  if (Object.keys(labels).length > 0 && (labels[PROXY_PROTOCOL_LABEL] === 'true') === enabled) {
    return { recreated: false, recreateRequired: false };
  }
  if (LIVE.includes(status)) return { recreated: false, recreateRequired: true };

  let reason: string;
  try {
    // ifNotRunning: the runtime re-reads the status, so a server woken since the check above keeps its players
    const result = await deps.runtime.recreate(server, { ifNotRunning: true });
    if (result.success && result.skipped === 'running') return { recreated: false, recreateRequired: true };
    if (result.success) return { recreated: true, recreateRequired: false };
    reason = result.error ?? result.stderr ?? 'unknown error';
  } catch (error) {
    reason = reasonOf(error);
  }
  return {
    recreated: false,
    recreateRequired: true,
    recreateWarning: `The stopped container of '${server}' could not be recreated (${reason}). ${staleStart(server)}`,
  };
}

/**
 * Turn PROXY protocol on or off for a server (#901): the router sends the
 * player's real address and Paper reads it.
 *
 * Enabling refuses a type without PROXY protocol (ServerSpecError
 * 'invalid_spec') and an mc-router older than 1.56.0 or of unknown version
 * (ProxyProtocolError), before writing anything: players could not connect
 * otherwise. Disabling is never refused. The new paper-global.yml is
 * prepared next; a file that cannot be updated (does not parse, not a
 * mapping) refuses the request (paper_global_failed) with nothing written.
 * Then the spec goes through updateServerSpec (off removes the field, so the
 * compose renders as before), then paper-global.yml is written; if that
 * write fails the spec is rolled back (best effort) and paper_global_failed
 * says whether the rollback worked.
 *
 * Then the container: none yet, or its label already matches, needs
 * nothing; a stopped one with the old label is recreated without starting,
 * so an auto-scale wake picks up the new label, env and paper-global.yml
 * together; a running one is left alone (recreateRequired). Failures there
 * are warnings (recreateWarning), not errors.
 *
 * Known risk, not handled here: paper-global.yml takes effect on the next
 * Paper start, but the label and env only on a recreate. For a running
 * server (or a stopped one whose recreate failed), a `docker restart` (or an
 * mc-router auto-scale wake / docker start) before mcctl stop && start
 * starts Paper with the new setting behind the old route: with it on, Paper
 * expects PROXY headers the router does not send (no one can join); with it
 * off, the router sends headers Paper does not expect.
 */
export async function setServerProxyProtocol(
  deps: ServerProxyProtocolDeps,
  server: string,
  enabled: boolean
): Promise<ServerProxyProtocolResult> {
  const loaded = await deps.specRepo.load(server);
  if (!loaded) throw new ServerSpecError('not_found', `Server '${server}' not found`, server);

  if (enabled) {
    const { type } = loaded.document;
    if (!supportsProxyProtocol(type)) {
      const message = proxyProtocolTypeMessage(type);
      throw new ServerSpecError('invalid_spec', `Cannot enable PROXY protocol for '${server}': ${message}`, server, [
        { path: 'routing.proxyProtocol', message },
      ]);
    }
    const running = (await deps.router.inspectRouterAsync())?.image;
    const problem = proxyProtocolRouterProblem([running, await deps.readConfiguredRouterImage()]);
    const upgrade = `run mcctl upgrade first, otherwise players could not connect to '${server}'`;
    if (problem?.code === 'router_too_old') {
      throw new ProxyProtocolError(
        problem.code,
        `mc-router ${problem.image} is older than ${MIN_PROXY_PROTOCOL_ROUTER_VERSION}, which PROXY protocol needs; ${upgrade}`,
        server
      );
    }
    if (problem) {
      throw new ProxyProtocolError(
        problem.code,
        `Cannot determine the mc-router version (no running mc-router and no router image in docker-compose.yml); ` +
          `PROXY protocol needs ${MIN_PROXY_PROTOCOL_ROUTER_VERSION} or newer: ${upgrade}`,
        server
      );
    }
  }

  const paperGlobalPath = deps.paperGlobalPath(server);
  let paperContent: string | undefined;
  try {
    paperContent = await deps.preparePaperGlobalProxyProtocol(paperGlobalPath, enabled);
  } catch (error) {
    throw new ProxyProtocolError(
      'paper_global_failed',
      `Cannot ${enabled ? 'enable' : 'disable'} PROXY protocol for '${server}': ${reasonOf(error)}. Nothing was changed`,
      server,
      { cause: error }
    );
  }

  const before = loaded.document.routing.proxyProtocol === true;
  const setSpec = (on: boolean) =>
    updateServerSpec(deps.specRepo, server, (doc) => {
      if (on) doc.routing.proxyProtocol = true;
      else delete doc.routing.proxyProtocol;
      return doc;
    });
  const specChanged = before !== enabled;
  if (specChanged) await setSpec(enabled);

  if (paperContent !== undefined) {
    try {
      await deps.writePaperGlobal(paperGlobalPath, paperContent);
    } catch (error) {
      let rollbackFailed: string | undefined;
      if (specChanged) {
        try {
          await setSpec(before);
        } catch (rollbackError) {
          rollbackFailed = reasonOf(rollbackError);
        }
        if (rollbackFailed === undefined) {
          throw new ProxyProtocolError(
            'paper_global_failed',
            `${paperGlobalPath} could not be written (${reasonOf(error)}), so servers/${server}/server.yaml was restored ` +
              `to routing.proxyProtocol: ${before} and nothing was changed. Fix that and run the command again`,
            server,
            { cause: error }
          );
        }
      }
      throw new ProxyProtocolError(
        'paper_global_failed',
        `servers/${server}/server.yaml now has routing.proxyProtocol: ${enabled}, but ${paperGlobalPath} was not updated ` +
          `(${reasonOf(error)})${rollbackFailed ? ` and restoring server.yaml failed (${rollbackFailed})` : ''}. ` +
          `Fix that and run the command again, or set proxies.proxy-protocol: ${enabled} in that file by hand`,
        server,
        { cause: error }
      );
    }
  }

  return {
    server,
    enabled,
    changed: specChanged || paperContent !== undefined,
    paperGlobalPath,
    ...(await syncContainer(deps, server, enabled)),
  };
}
