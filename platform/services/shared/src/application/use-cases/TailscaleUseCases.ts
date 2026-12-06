/**
 * Tailscale sidecar setup / start / stop (#898).
 *
 * Setup writes the platform files, starts the sidecar, waits for it to log in,
 * then syncs: TAILSCALE_CONSOLE_URL, the sidecar's tailnet IP in HOST_IPS and
 * a re-render of every server spec. Running servers whose router hosts lack
 * the new address are reported, never recreated here.
 */
import {
  DEFAULT_TAILSCALE_HOSTNAME,
  lastUsableIPv4,
  tailscaleSetupIssues,
  withSidecarHostIp,
} from '../../domain/services/tailscale.js';
import type { McctlConfig } from '../../types/index.js';
import { RuntimeUnavailableError, type IContainerRuntimePort } from '../ports/outbound/IContainerRuntimePort.js';
import type { IServerSpecRepository } from '../ports/outbound/IServerSpecRepository.js';
import type { ITailscaleAgentPort, TailscaleStatus } from '../ports/outbound/ITailscaleAgentPort.js';
import type { ITailscaleFilesPort } from '../ports/outbound/ITailscaleFilesPort.js';
import { rerenderServerSpecs } from './updateServerSpec.js';

export type TailscaleErrorCode =
  | 'invalid_input'
  | 'not_initialized'
  | 'compose_refused'
  | 'not_set_up'
  | 'start_failed'
  | 'auth_key_invalid'
  | 'auth_key_required'
  | 'login_timeout';

export class TailscaleError extends Error {
  constructor(
    readonly code: TailscaleErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'TailscaleError';
  }
}

export interface TailscaleDeps {
  agent: ITailscaleAgentPort;
  files: ITailscaleFilesPort;
  specs: IServerSpecRepository;
  runtime: Pick<IContainerRuntimePort, 'listStates'>;
  /** Host addresses to keep in HOST_IPS when `.env` has neither HOST_IPS nor HOST_IP. */
  detectHostIps: () => Promise<string[]>;
  /** How long to wait for the sidecar to log in (default 75s; containerboot gives up after 60s). */
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
}

export interface TailscaleSetupInput {
  /** `tskey-...`; required until `tailscale/state` holds a node identity. */
  authKey?: string;
  /** Tailnet hostname (default: `.env` TAILSCALE_HOSTNAME, else `mcctl`). */
  hostname?: string;
  /** Send PROXY protocol v2 to mc-router; only honoured with a fixed sidecar address. */
  proxyProtocol?: boolean;
}

export interface TailscaleSyncResult {
  status: TailscaleStatus;
  /** `https://<MagicDNS name>`. */
  consoleUrl: string;
  /** HOST_IPS after the sync. */
  hostIps: string[];
  /** Servers re-rendered / that failed to re-render. */
  rerendered: string[];
  failed: Array<{ server: string; reason: string }>;
  /** Running servers whose router hosts lack the sidecar address: recreate them to apply. */
  recreateNeeded: string[];
  warnings: string[];
}

export interface TailscaleSetupResult extends TailscaleSyncResult {
  composeService: 'added' | 'present';
  /** The sidecar's address on minecraft-net; null when the network has no subnet (no PROXY receive then). */
  fixedIPv4: string | null;
  /** Whether serve.json sends PROXY protocol v2. */
  proxyProtocol: boolean;
}

/**
 * `tailscale up` (run by containerboot) prints the control server's refusal as
 * `backend error: <message>` (cmd/tailscale/cli/up.go), e.g. `backend error:
 * invalid key: API key does not exist`. The message text comes from the
 * control server, so match the key wording on that line only.
 */
const KEY_REJECTED = /backend error:.*\b(?:invalid key|auth ?key)\b/i;

export class SetupTailscaleUseCase {
  constructor(private readonly deps: TailscaleDeps) {}

  async execute(input: TailscaleSetupInput): Promise<TailscaleSetupResult> {
    const { agent, files } = this.deps;
    const env = files.readEnv();
    const hostname = input.hostname ?? (env.get('TAILSCALE_HOSTNAME') || DEFAULT_TAILSCALE_HOSTNAME);
    const authKey = input.authKey ?? (env.get('TAILSCALE_AUTH_KEY') || undefined);
    const issues = tailscaleSetupIssues({ authKey, hostname, hasNodeState: files.hasNodeState() });
    if (issues.length > 0) throw new TailscaleError('invalid_input', issues.join('; '));

    const network = env.get('MINECRAFT_NETWORK') || 'minecraft-net';
    const subnet = await agent.networkSubnet(network);
    const subnetIPv4 = subnet ? lastUsableIPv4(subnet) : null;
    const warnings: string[] = [];
    if (!subnetIPv4) {
      warnings.push(
        `${network} has no configured IPv4 subnet, so the sidecar gets no fixed address and mc-router cannot be told to trust PROXY headers from it: PROXY receive cannot be enabled`
      );
    }

    const { composeService, fixedAddress } = files.ensureFiles({
      fixedAddress: subnetIPv4 !== null,
      proxyProtocol: Boolean(input.proxyProtocol),
    });
    if (composeService === 'missing') {
      throw new TailscaleError('not_initialized', 'No docker-compose.yml in the mcctl root: run mcctl init first');
    }
    if (composeService === 'refused') {
      throw new TailscaleError(
        'compose_refused',
        'docker-compose.yml cannot be patched safely (unusual layout): add the tailscale service by hand'
      );
    }

    const fixedIPv4 = fixedAddress ? subnetIPv4 : null;
    const proxyProtocol = Boolean(input.proxyProtocol) && fixedIPv4 !== null;
    if (subnetIPv4 && !fixedAddress) {
      warnings.push(
        'The tailscale service in docker-compose.yml has no fixed address (it was added while the network had no subnet), so PROXY cannot be enabled: remove the service and run setup again to re-add it'
      );
    }

    await updateChangedEnv(files, env, {
      ...(input.authKey ? { TAILSCALE_AUTH_KEY: input.authKey } : {}),
      TAILSCALE_HOSTNAME: hostname,
      ...(subnetIPv4 ? { TAILSCALE_IPV4: subnetIPv4 } : {}),
    });

    const status = await startAndWait(this.deps, Boolean(authKey));
    const sync = await syncTailscale(this.deps, status, { tailscaleEnabled: true });
    return { ...sync, warnings: [...warnings, ...sync.warnings], composeService, fixedIPv4, proxyProtocol };
  }
}

export class StartTailscaleUseCase {
  constructor(private readonly deps: TailscaleDeps) {}

  async execute(): Promise<TailscaleSyncResult> {
    if (!this.deps.files.loadConfig()?.tailscaleEnabled) {
      throw new TailscaleError('not_set_up', 'Tailscale is not set up: run tailscale setup first');
    }
    const hasKey = Boolean(this.deps.files.readEnv().get('TAILSCALE_AUTH_KEY'));
    return syncTailscale(this.deps, await startAndWait(this.deps, hasKey), {});
  }
}

export class StopTailscaleUseCase {
  constructor(private readonly deps: Pick<TailscaleDeps, 'agent'>) {}

  execute(): Promise<void> {
    return this.deps.agent.stop();
  }
}

/** Set the keys whose value differs, so a repeated run leaves `.env` as it is. */
async function updateChangedEnv(
  files: ITailscaleFilesPort,
  env: Map<string, string>,
  wanted: Record<string, string>
): Promise<void> {
  const changed = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => env.get(key) !== value));
  if (Object.keys(changed).length > 0) await files.updateEnv(changed);
}

async function startAndWait(deps: TailscaleDeps, hasKey: boolean): Promise<TailscaleStatus> {
  const { agent } = deps;
  // logs older than this are from an earlier run (an old key)
  const startedAt = new Date();
  try {
    await agent.start();
  } catch (error) {
    throw new TailscaleError('start_failed', `Could not start the Tailscale sidecar: ${(error as Error).message}`);
  }

  const timeoutMs = deps.waitTimeoutMs ?? 75_000;
  const interval = deps.pollIntervalMs ?? 2_000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let status: TailscaleStatus | undefined;
    try {
      status = await agent.status();
    } catch (error) {
      // the runtime may be slow or briefly gone while the sidecar (re)starts; RuntimeQueryTimeoutError is one too
      if (!(error instanceof RuntimeUnavailableError)) throw error;
    }
    if (status?.backendState === 'Running' && status.tailnetIPv4 && status.dnsName) return status;
    if (Date.now() >= deadline) return loginFailed(agent, status, hasKey, startedAt);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

async function loginFailed(
  agent: ITailscaleAgentPort,
  status: TailscaleStatus | undefined,
  hasKey: boolean,
  startedAt: Date
): Promise<never> {
  // ponytail: classified once at the deadline, so a rejected key also waits the full timeout
  const logs = await agent.logs(200, startedAt).catch((error: unknown) => {
    if (error instanceof RuntimeUnavailableError) return '';
    throw error;
  });
  if (KEY_REJECTED.test(logs)) {
    throw new TailscaleError('auth_key_invalid', 'Tailscale rejected the auth key (invalid or expired): create a new one');
  }
  if (!hasKey) {
    throw new TailscaleError('auth_key_required', 'The sidecar did not log in and no auth key is set: pass an auth key');
  }
  const state = status ? (status.backendState ?? status.containerStatus) : 'unknown, the container runtime did not answer';
  throw new TailscaleError(
    'login_timeout',
    `The sidecar did not reach Running (state: ${state})${status?.authUrl ? `; log in at ${status.authUrl}` : ''}`
  );
}

async function syncTailscale(
  deps: TailscaleDeps,
  status: TailscaleStatus,
  configPatch: Partial<McctlConfig>
): Promise<TailscaleSyncResult> {
  const { files } = deps;
  const sidecarIp = status.tailnetIPv4!;
  const consoleUrl = `https://${status.dnsName}`;
  const warnings: string[] = [];

  const env = files.readEnv();
  let current = (env.get('HOST_IPS')?.trim() || env.get('HOST_IP')?.trim() || '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (current.length === 0) {
    current = await deps.detectHostIps();
    if (current.length > 0) {
      warnings.push(
        `HOST_IPS and HOST_IP were unset: pinned the detected host address ${current.join(', ')} next to the tailnet one; edit HOST_IPS if it is wrong`
      );
    }
  }
  const config = files.loadConfig();
  // no known host address: HOST_IPS with only the sidecar would drop the LAN router hosts
  const hostIps = current.length > 0 ? withSidecarHostIp(current, sidecarIp, config?.tailscaleNodeIp) : [];
  if (hostIps.length === 0) {
    warnings.push(
      `No host address is known, so the sidecar address ${sidecarIp} was not added to HOST_IPS: set HOST_IPS (or HOST_IP) in .env and run setup again`
    );
  }
  await updateChangedEnv(files, env, {
    TAILSCALE_CONSOLE_URL: consoleUrl,
    ...(hostIps.length > 0 ? { HOST_IPS: hostIps.join(',') } : {}),
  });

  const patch: Partial<McctlConfig> = { ...configPatch, tailscaleNodeIp: sidecarIp };
  if (Object.entries(patch).some(([key, value]) => config?.[key as keyof McctlConfig] !== value)) {
    files.updateConfig(patch);
  }

  if (!status.certDomain) {
    warnings.push(`HTTPS certificates are disabled in this tailnet, so ${consoleUrl} will not load: enable HTTPS in the admin console`);
  }

  if (hostIps.length === 0) return { status, consoleUrl, hostIps, rerendered: [], failed: [], recreateNeeded: [], warnings };

  const { updated, failed } = await rerenderServerSpecs(deps.specs);
  const states = await deps.runtime.listStates();
  const recreateNeeded = updated.filter((name) => {
    // Docker runtime: server workloads are mc-<name>
    const state = states.get(`mc-${name}`);
    return state?.status === 'running' && !state.hostname.split(',').includes(`${name}.${sidecarIp}.nip.io`);
  });

  return { status, consoleUrl, hostIps, rerendered: updated, failed, recreateNeeded, warnings };
}
