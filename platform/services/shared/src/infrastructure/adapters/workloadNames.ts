/**
 * Docker naming rules for server workloads (ADR-0001, D4 #665).
 *
 * The runtime rules (`mc-<server>` container, `<server>.local` hostname) live
 * here, not in the domain. No runtime imports: ServerName builds its
 * reserved-name message here and `@minecraft-docker/shared/naming` must stay browser-safe.
 */
import type { ServerName } from '../../domain/value-objects/ServerName.js';

const valueOf = (server: ServerName | string): string => (typeof server === 'string' ? server : server.value);

/** Docker container (compose service) name of a server: `mc-<server>`. */
export function containerNameOf(server: ServerName | string): string {
  return `mc-${valueOf(server)}`;
}

/** Docker labels mcctl puts on its workloads (#674): role `server` | `router` | `playit` | `tailscale` (#898), and the server name. */
export const ROLE_LABEL = 'io.mcctl.role';
export const SERVER_LABEL = 'io.mcctl.server';

/** The labels that mark a server's container as mcctl's (#674): discovery selects on them, not on the name. */
export function serverLabelsOf(server: ServerName | string): Record<string, string> {
  return { [SERVER_LABEL]: valueOf(server), [ROLE_LABEL]: 'server' };
}

/** mDNS hostname of a server for mc-router: `<server>.local`. */
export function serverHostnameOf(server: ServerName | string): string {
  return `${valueOf(server)}.local`;
}

/**
 * The workload a port argument names. A ServerName maps to its container; a
 * string is taken as the container name itself (the deprecated v2 form).
 */
export function workloadNameOf(name: ServerName | string): string {
  return typeof name === 'string' ? name : containerNameOf(name);
}
