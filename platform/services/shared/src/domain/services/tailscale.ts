/**
 * Tailscale sidecar rules (#898). Pure: no I/O.
 */

/** The sidecar's tailnet hostname when none is given. */
export const DEFAULT_TAILSCALE_HOSTNAME = 'mcctl';

/** Tailscale auth keys look like `tskey-auth-k123-abc`; only these characters reach `.env`. */
const AUTH_KEY = /^tskey-[A-Za-z0-9-]+$/;
/** One DNS label, lowercase: the node's MagicDNS name is `<hostname>.<tailnet>.ts.net`. */
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * What is wrong with a setup request, [] when it can go ahead. The key is
 * needed for the first login only: once the state dir holds a node identity
 * (`tailscaled.state`) it may be omitted.
 */
export function tailscaleSetupIssues(input: {
  authKey?: string;
  hostname: string;
  hasNodeState: boolean;
}): string[] {
  const issues: string[] = [];
  if (!input.authKey) {
    if (!input.hasNodeState) {
      issues.push('A Tailscale auth key is required for the first login (create one in the Tailscale admin console)');
    }
  } else if (!AUTH_KEY.test(input.authKey)) {
    issues.push("The auth key must start with 'tskey-' and contain only letters, digits and hyphens");
  }
  if (!DNS_LABEL.test(input.hostname)) {
    issues.push(
      `Invalid hostname '${input.hostname}': use 1-63 lowercase letters, digits and hyphens, not starting or ending with a hyphen`
    );
  }
  return issues;
}

/**
 * The last usable IPv4 address of a subnet (broadcast - 1): the sidecar's
 * fixed address on minecraft-net, 172.28.255.254 for 172.28.0.0/16. null when
 * `cidr` is not an IPv4 subnet with room for hosts (/0-/30).
 */
export function lastUsableIPv4(cidr: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(cidr.trim());
  if (!match) return null;
  const octets = match.slice(1, 5).map(Number);
  const prefix = Number(match[5]);
  if (octets.some((o) => o > 255) || prefix > 30) return null;
  const address = octets.reduce((acc, o) => acc * 256 + o, 0);
  const size = 2 ** (32 - prefix);
  const last = Math.floor(address / size) * size + size - 2;
  return [24, 16, 8, 0].map((shift) => Math.floor(last / 2 ** shift) % 256).join('.');
}

/**
 * HOST_IPS with the sidecar's tailnet IP: a stale previous sidecar IP is
 * replaced in place, other entries (LAN, the host's own tailnet IP) stay.
 */
export function withSidecarHostIp(hostIps: string[], sidecarIp: string, previousIp?: string): string[] {
  const stale = previousIp && previousIp !== sidecarIp ? previousIp : undefined;
  if (hostIps.includes(sidecarIp)) return stale ? hostIps.filter((ip) => ip !== stale) : hostIps;
  if (stale && hostIps.includes(stale)) return hostIps.map((ip) => (ip === stale ? sidecarIp : ip));
  return [...hostIps, sidecarIp];
}
