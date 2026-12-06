import { ServerTypeEnum } from '../value-objects/ServerType.js';

/**
 * PROXY protocol (#901): mc-router sends the player's real address to a
 * server whose route carries `mc-router.proxyProtocol: "true"`. Pure.
 */

/** mc-router per-route PROXY protocol label (mc-router 1.56.0+), rendered from routing.proxyProtocol. */
export const PROXY_PROTOCOL_LABEL = 'mc-router.proxyProtocol';

/** Server types that read PROXY protocol headers (paper-global.yml `proxies.proxy-protocol`). */
export const PROXY_PROTOCOL_SERVER_TYPES: readonly ServerTypeEnum[] = [
  ServerTypeEnum.PAPER,
  ServerTypeEnum.PURPUR,
  ServerTypeEnum.FOLIA,
];

/** Whether a server of `type` (any case, as existing specs hold it) can take PROXY protocol. */
export function supportsProxyProtocol(type: string): boolean {
  return PROXY_PROTOCOL_SERVER_TYPES.some((t) => t === type.toUpperCase());
}

/** Why `routing.proxyProtocol: true` is refused for `type`. */
export function proxyProtocolTypeMessage(type: string): string {
  const names = PROXY_PROTOCOL_SERVER_TYPES;
  return `PROXY protocol is supported only for ${names.slice(0, -1).join(', ')} and ${names.at(-1)} servers (type is ${type})`;
}

/** First mc-router release with the per-route `mc-router.proxyProtocol` label. */
export const MIN_PROXY_PROTOCOL_ROUTER_VERSION = '1.56.0';
const MIN = [1, 56, 0];

/** [major, minor, patch] of an image tag like `1.57.2` or `v1.56`; undefined for latest, main, no tag. */
function tagVersion(image: string): number[] | undefined {
  const name = image.split('@')[0]!;
  const last = name.slice(name.lastIndexOf('/') + 1);
  const colon = last.indexOf(':');
  if (colon < 0) return undefined;
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/.exec(last.slice(colon + 1));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : undefined;
}

function older(v: number[], min: number[]): boolean {
  for (let i = 0; i < min.length; i++) if (v[i] !== min[i]) return v[i]! < min[i]!;
  return false;
}

export type ProxyProtocolRouterProblem =
  | { code: 'router_too_old'; image: string }
  | { code: 'router_version_unknown' };

/**
 * Why the mc-router `images` (running and configured; undefined/'' = not
 * found) cannot route PROXY protocol, or undefined. A semver tag below
 * 1.56.0 refuses; non-semver tags (latest, main) pass; no image at all
 * refuses, since the version cannot be determined.
 */
export function proxyProtocolRouterProblem(images: ReadonlyArray<string | undefined>): ProxyProtocolRouterProblem | undefined {
  const known = images.filter((i): i is string => !!i);
  if (known.length === 0) return { code: 'router_version_unknown' };
  const old = known.find((image) => {
    const v = tagVersion(image);
    return v !== undefined && older(v, MIN);
  });
  return old === undefined ? undefined : { code: 'router_too_old', image: old };
}
