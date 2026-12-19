import type { ContainerStatus } from '../../../types/index.js';

/**
 * What the sidecar reports (#898), from `tailscale status --json` inside the
 * container. Fields the node cannot answer (container not running, not
 * logged in) are null.
 */
export interface TailscaleStatus {
  containerStatus: ContainerStatus;
  /** `BackendState`: NoState, NeedsLogin, NeedsMachineAuth, Stopped, Starting, Running. */
  backendState: string | null;
  hostname: string | null;
  /** MagicDNS name without the trailing dot, e.g. `mcctl.tail1234.ts.net`. */
  dnsName: string | null;
  tailnetIPv4: string | null;
  /** First `CertDomains` entry; null when HTTPS certificates are disabled in the tailnet. */
  certDomain: string | null;
  /** The node serves something (`tailscale serve status --json` is not empty). */
  serveConfigured: boolean;
  /** A TCP handler of the live serve config sends PROXY protocol (`ProxyProtocol`), #942. */
  serveProxyProtocol: boolean;
  online: boolean;
  /** Login URL while `NeedsLogin`, for troubleshooting. */
  authUrl?: string;
}

/** The PROXY protocol settings of the live mc-router container (#900). */
export interface RouterProxyEnv {
  running: boolean;
  /** `RECEIVE_PROXY_PROTOCOL` is true. */
  receive: boolean;
  /** `TRUSTED_PROXIES` entries (CIDRs or addresses). */
  trusted: string[];
}

/**
 * Tailscale sidecar agent - Outbound Port (#898). The sidecar is the compose
 * service `tailscale` (profile `tailscale`), found by its io.mcctl.role label.
 */
export interface TailscaleAgentStartOptions {
  registration?: { mode: 'browser' } | { mode: 'oauth'; token: string };
  /** Ignore bootstrap credentials and resume from the persisted node state. */
  reuseNodeState?: boolean;
  hostname?: string;
  fixedIPv4?: string;
}

export interface ITailscaleAgentPort {
  /** Reserve sidecar changes for this process. Null means a live process owns the reservation. */
  acquireOperation?(): Promise<(() => Promise<void>) | null>;
  /** Create and start the sidecar. Rejects with the runtime's output when it fails. */
  start(options?: TailscaleAgentStartOptions): Promise<void>;
  /** Restore automatic restarts after a successful interactive setup. */
  completeRegistration?(): Promise<void>;
  discardRegistrationToken?(): Promise<void>;
  /** Stop the sidecar. Rejects with the runtime's output when it fails. */
  stop(): Promise<void>;
  /** Rejects with RuntimeUnavailableError when the runtime cannot be asked. */
  status(): Promise<TailscaleStatus>;
  /** The last `tail` log lines of the sidecar, only those written since `since` when given ('' when there is no container). */
  logs(tail: number, since?: Date): Promise<string>;
  /**
   * The configured IPv4 subnet of a network (e.g. `172.28.0.0/16`), null when
   * it has none. Rejects with RuntimeUnavailableError when it cannot be inspected.
   */
  networkSubnet(network: string): Promise<string | null>;
  /** The live router container's PROXY env, null when there is no router container. Rejects with RuntimeUnavailableError when it cannot be inspected. */
  routerEnv(): Promise<RouterProxyEnv | null>;
}
