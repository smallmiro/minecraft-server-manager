/**
 * Tailscale sidecar setup / start / stop (#898).
 *
 * Setup writes the platform files, starts the sidecar, waits for it to log in,
 * then syncs: TAILSCALE_CONSOLE_URL, the sidecar's tailnet IP in HOST_IPS and
 * a re-render of every server spec. Running servers whose router hosts lack
 * the new address are reported, never recreated here; servers that are not
 * running are recreated (without starting) so their labels are current (#900).
 * With PROXY protocol the router gets RECEIVE_PROXY_PROTOCOL and trusts only
 * the sidecar's fixed address (/32, never the subnet).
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
  runtime: Pick<IContainerRuntimePort, 'listStates' | 'recreate'>;
  /** `docker compose up -d router` with the caller's env; child_process stays in the caller (#900). */
  recreateRouter?: () => Promise<void>;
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
  /** Send PROXY protocol v2 to mc-router (default true); only honoured with a fixed sidecar address. */
  proxyProtocol?: boolean;
  /** Recreate mc-router when its env changed (default false: the caller reports `routerRecreateNeeded`). */
  recreateRouter?: boolean;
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
  /** Servers that were not running and were recreated (without starting) to pick up the new hosts. */
  recreated: string[];
  /** The router env changed: recreate mc-router to apply it (drops connected players briefly). */
  routerRecreateNeeded: boolean;
  warnings: string[];
}

export interface TailscaleSetupResult extends TailscaleSyncResult {
  composeService: 'added' | 'present';
  /** The sidecar's address on minecraft-net; null when the network has no subnet (no PROXY receive then). */
  fixedIPv4: string | null;
  /** Whether serve.json sends PROXY protocol v2 and the router receives it. */
  proxyProtocol: boolean;
  /** mc-router was recreated by this run (needs `recreateRouter`). */
  routerRecreated: boolean;
}

const RECEIVE = 'ROUTER_RECEIVE_PROXY_PROTOCOL';
const TRUSTED = 'ROUTER_TRUSTED_PROXIES';
const isOn = (v: string | undefined) => ['true', '1'].includes((v ?? '').trim().toLowerCase());
const ROUTER_KEYS = [RECEIVE, TRUSTED];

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

    const wantProxy = input.proxyProtocol ?? true;
    const { composeService, fixedAddress } = files.ensureFiles({
      fixedAddress: subnetIPv4 !== null,
      proxyProtocol: wantProxy,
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
    const proxyProtocol = wantProxy && fixedIPv4 !== null;
    if (subnetIPv4 && !fixedAddress) {
      warnings.push(
        'The tailscale service in docker-compose.yml has no fixed address (it was added while the network had no subnet), so PROXY cannot be enabled: remove the service and run setup again to re-add it'
      );
    }

    const changed = await updateChangedEnv(files, env, {
      ...(input.authKey ? { TAILSCALE_AUTH_KEY: input.authKey } : {}),
      TAILSCALE_HOSTNAME: hostname,
      ...(subnetIPv4 ? { TAILSCALE_IPV4: subnetIPv4 } : {}),
      // PROXY off after it was on: the router must stop expecting the header
      ...(proxyProtocol
        ? { [RECEIVE]: 'true', [TRUSTED]: `${fixedIPv4}/32` }
        : isOn(env.get(RECEIVE))
          ? { [RECEIVE]: 'false', [TRUSTED]: '' }
          : {}),
    });
    const routerRecreateNeeded = changed.some((key) => ROUTER_KEYS.includes(key));

    const status = await startAndWait(this.deps, Boolean(authKey));
    const sync = await syncTailscale(this.deps, status, { tailscaleEnabled: true }, routerRecreateNeeded);
    let routerRecreated = false;
    if (input.recreateRouter && routerRecreateNeeded) {
      try {
        if (!this.deps.recreateRouter) throw new Error('this caller cannot recreate the router');
        await this.deps.recreateRouter();
        routerRecreated = true;
      } catch (error) {
        sync.warnings.push(`Could not recreate mc-router: ${(error as Error).message}`);
      }
    }
    return { ...sync, warnings: [...warnings, ...sync.warnings], composeService, fixedIPv4, proxyProtocol, routerRecreated };
  }
}

export class StartTailscaleUseCase {
  constructor(private readonly deps: TailscaleDeps) {}

  async execute(): Promise<TailscaleSyncResult> {
    if (!this.deps.files.loadConfig()?.tailscaleEnabled) {
      throw new TailscaleError('not_set_up', 'Tailscale is not set up: run tailscale setup first');
    }
    const env = this.deps.files.readEnv();
    // keep the trusted proxy equal to the address compose gives the sidecar (TAILSCALE_IPV4)
    const ip = env.get('TAILSCALE_IPV4')?.trim();
    const changed =
      ip && isOn(env.get(RECEIVE)) ? await updateChangedEnv(this.deps.files, env, { [TRUSTED]: `${ip}/32` }) : [];
    const hasKey = Boolean(env.get('TAILSCALE_AUTH_KEY'));
    return syncTailscale(this.deps, await startAndWait(this.deps, hasKey), {}, changed.length > 0);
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
): Promise<string[]> {
  const changed = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => env.get(key) !== value));
  if (Object.keys(changed).length > 0) await files.updateEnv(changed);
  return Object.keys(changed);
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
  configPatch: Partial<McctlConfig>,
  routerRecreateNeeded = false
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

  if (hostIps.length === 0) {
    return { status, consoleUrl, hostIps, rerendered: [], failed: [], recreateNeeded: [], recreated: [], routerRecreateNeeded, warnings };
  }

  const { updated, failed } = await rerenderServerSpecs(deps.specs);
  const states = await deps.runtime.listStates();
  const recreateNeeded: string[] = [];
  const recreated: string[] = [];
  for (const name of updated) {
    // Docker runtime: server workloads are mc-<name>
    const state = states.get(`mc-${name}`);
    if (!state || state.hostname.split(',').includes(`${name}.${sidecarIp}.nip.io`)) continue;
    if (state.status === 'running') {
      recreateNeeded.push(name);
      continue;
    }
    // not running: recreated without starting, so no player is affected and a wake-up uses the new label
    const result = await deps.runtime.recreate(name, { ifNotRunning: true });
    if (result.skipped === 'running') recreateNeeded.push(name);
    else if (result.success) recreated.push(name);
    else warnings.push(`Could not recreate ${name} to refresh its router hosts: ${result.error ?? 'unknown error'}`);
  }

  return { status, consoleUrl, hostIps, rerendered: updated, failed, recreateNeeded, recreated, routerRecreateNeeded, warnings };
}
