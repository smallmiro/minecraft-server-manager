import { ServerSpecError } from '../../domain/server-spec/ServerSpecDocument.js';
import {
  MIN_PROXY_PROTOCOL_ROUTER_VERSION,
  proxyProtocolRouterProblem,
  proxyProtocolTypeMessage,
  supportsProxyProtocol,
} from '../../domain/server-spec/proxyProtocol.js';
import type { IServerSpecRepository } from '../ports/outbound/IServerSpecRepository.js';
import type { IRouterStatusPort } from '../ports/outbound/IRouterStatusPort.js';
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
  /** The running router; its image is checked when enabling. */
  router: Pick<IRouterStatusPort, 'inspectRouterAsync'>;
  /** The mc-router image the platform docker-compose.yml configures; undefined when not found. */
  readConfiguredRouterImage(): Promise<string | undefined>;
  /** Absolute path of the server's paper-global.yml. */
  paperGlobalPath(server: string): string;
  /** Set proxies.proxy-protocol in that file; whether it changed. */
  setPaperGlobalProxyProtocol(file: string, enabled: boolean): Promise<boolean>;
}

export interface ServerProxyProtocolResult {
  server: string;
  enabled: boolean;
  /** server.yaml (and the files rendered from it) or paper-global.yml changed. */
  changed: boolean;
  paperGlobalPath: string;
  /**
   * Always true: the label and USES_PROXY_PROTOCOL apply only when the
   * container is recreated (mcctl stop <s> && mcctl start <s>; a restart
   * keeps the old ones). This use case never recreates it, and an earlier
   * call may have been left without a recreate.
   */
  recreateRequired: true;
}

/**
 * Turn PROXY protocol on or off for a server (#901): the router sends the
 * player's real address and Paper reads it.
 *
 * Enabling refuses a type without PROXY protocol (ServerSpecError
 * 'invalid_spec') and an mc-router older than 1.56.0 or of unknown version
 * (ProxyProtocolError), before writing anything: players could not connect
 * otherwise. Disabling is never refused. Then the spec goes through
 * updateServerSpec (off removes the field, so the compose renders as
 * before), then paper-global.yml is set.
 *
 * Known risk, not handled here: paper-global.yml takes effect on the next
 * Paper start, but the label and env only on a recreate. A `docker restart`
 * or an mc-router auto-scale wake (docker start) between this call and the
 * recreate starts Paper with the new setting behind the old route: with it
 * on, Paper expects PROXY headers the router does not send (no one can
 * join); with it off, the router sends headers Paper does not expect.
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

  const specChanged = (loaded.document.routing.proxyProtocol === true) !== enabled;
  if (specChanged) {
    await updateServerSpec(deps.specRepo, server, (doc) => {
      if (enabled) doc.routing.proxyProtocol = true;
      else delete doc.routing.proxyProtocol;
      return doc;
    });
  }

  const paperGlobalPath = deps.paperGlobalPath(server);
  let paperChanged: boolean;
  try {
    paperChanged = await deps.setPaperGlobalProxyProtocol(paperGlobalPath, enabled);
  } catch (error) {
    throw new ProxyProtocolError(
      'paper_global_failed',
      `servers/${server}/server.yaml now has routing.proxyProtocol: ${enabled}, but ${paperGlobalPath} was not updated ` +
        `(${(error as Error).message}). Fix that and run the command again, or set proxies.proxy-protocol: ${enabled} ` +
        'in that file by hand',
      server,
      { cause: error }
    );
  }

  return { server, enabled, changed: specChanged || paperChanged, paperGlobalPath, recreateRequired: true };
}
