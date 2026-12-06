import type { McctlConfig } from '../../../types/index.js';

export interface TailscaleFilesOptions {
  /** Pin the sidecar to `${TAILSCALE_IPV4}` on minecraft-net (the network needs a configured subnet). */
  fixedAddress: boolean;
  /** serve.json sends PROXY protocol v2 to mc-router, which must then receive it (#900). */
  proxyProtocol: boolean;
}

/** compose service: added now, already there, refused (cannot be patched safely), or no docker-compose.yml. */
export type TailscaleComposeServiceResult = 'added' | 'present' | 'refused' | 'missing';

/**
 * The platform files the Tailscale sidecar needs (#898): `.env`,
 * docker-compose.yml, `tailscale/` and `.mcctl.json` under the mcctl root.
 */
export interface ITailscaleFilesPort {
  /** The root `.env` values (empty when there is none). */
  readEnv(): Map<string, string>;
  /** Set `.env` keys; other lines stay byte-identical. */
  updateEnv(updates: Record<string, string>): Promise<void>;
  /** `tailscale/state` already holds a node identity (`tailscaled.state`). */
  hasNodeState(): boolean;
  /**
   * Add the compose service (with a .bak-<stamp> backup), write
   * `tailscale/config/serve.json` atomically, create `tailscale/state` (0700)
   * when missing and add `tailscale/` to an existing root `.gitignore`.
   * 'refused' or 'missing' writes nothing.
   */
  ensureFiles(options: TailscaleFilesOptions): { composeService: TailscaleComposeServiceResult };
  /** `.mcctl.json`, null when missing or unreadable. */
  loadConfig(): McctlConfig | null;
  /** Merge keys into `.mcctl.json`. */
  updateConfig(patch: Partial<McctlConfig>): void;
}
