/**
 * Tailscale sidecar setup / start / stop (#898).
 *
 * Setup writes the platform files, starts the sidecar, waits for it to log in,
 * then syncs: TAILSCALE_CONSOLE_URL, the sidecar's tailnet IP in HOST_IPS and
 * a re-render of every server spec. Running servers whose router hosts lack
 * the new address are reported, never recreated here; servers that are not
 * running are recreated (without starting) so their labels are current (#900).
 * With PROXY protocol the router gets RECEIVE_PROXY_PROTOCOL and trusts only
 * the sidecar's fixed address (/32, never the subnet). Router first, sidecar
 * second: serve.json sends PROXY only while the live router accepts the
 * sidecar's address, or the player connections would break.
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
import type { ITailscaleAgentPort, RouterProxyEnv, TailscaleStatus } from '../ports/outbound/ITailscaleAgentPort.js';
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
  | 'login_timeout'
  | 'login_cancelled'
  | 'busy';

export class TailscaleError extends Error {
  constructor(
    readonly code: TailscaleErrorCode,
    message: string,
    readonly authUrl?: string,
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
  login?: 'browser';
  /** Tailnet hostname (default: `.env` TAILSCALE_HOSTNAME, else `mcctl`). */
  hostname?: string;
  /** Send PROXY protocol v2 to mc-router (default true); only honoured with a fixed sidecar address. */
  proxyProtocol?: boolean;
  /** Recreate mc-router when its env changed (default false: the caller reports `routerRecreateNeeded`). */
  recreateRouter?: boolean;
}

export interface TailscaleRegistrationOptions {
  onStatus?: (status: TailscaleStatus) => void;
  signal?: AbortSignal;
  /** Server-side, single-use credential from a completed OAuth consent. */
  provisioningToken?: string;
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
  /** The live router's PROXY env differs from `.env`: recreate mc-router to apply it (drops connected players briefly). */
  routerRecreateNeeded: boolean;
  /** mc-router was recreated by this run (needs `recreateRouter`). */
  routerRecreated: boolean;
  /** serve.json sends PROXY protocol v2: PROXY is wanted and the live router accepts the sidecar. */
  proxyProtocol: boolean;
  /** PROXY is wanted but waits for the router (recreate it, or `mcctl upgrade` first). */
  proxyProtocolPending: boolean;
  warnings: string[];
}

export interface TailscaleSetupResult extends TailscaleSyncResult {
  composeService: 'added' | 'present';
  /** The sidecar's address on minecraft-net; null when the network has no subnet (no PROXY receive then). */
  fixedIPv4: string | null;
}

export interface TailscaleStartInput {
  /** Recreate mc-router when its live env differs from `.env` (default false). */
  recreateRouter?: boolean;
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

async function runTailscaleOperation<T>(agent: ITailscaleAgentPort, run: () => Promise<T>): Promise<T> {
  const release = await agent.acquireOperation?.();
  if (release === null) throw new TailscaleError('busy', 'Another Tailscale operation is running');
  try {
    return await run();
  } finally {
    await release?.();
  }
}

export class SetupTailscaleUseCase {
  constructor(private readonly deps: TailscaleDeps) {}

  execute(input: TailscaleSetupInput, registration?: TailscaleRegistrationOptions): Promise<TailscaleSetupResult> {
    return runTailscaleOperation(this.deps.agent, () => this.setup(input, registration));
  }

  private async setup(input: TailscaleSetupInput, registration?: TailscaleRegistrationOptions): Promise<TailscaleSetupResult> {
    const { agent, files } = this.deps;
    const env = files.readEnv();
    const hostname = input.hostname ?? (env.get('TAILSCALE_HOSTNAME') || DEFAULT_TAILSCALE_HOSTNAME);
    const interactive = input.login === 'browser' || Boolean(registration?.provisioningToken);
    const previouslyKeyless = files.loadConfig()?.tailscaleReuseNodeState === true;
    const reuseNodeState = previouslyKeyless && !input.authKey;
    if (interactive && input.authKey) throw new TailscaleError('invalid_input', 'Choose browser login or an auth key');
    checkLoginCancelled(registration?.signal);
    const authKey = interactive || reuseNodeState ? undefined : input.authKey ?? (env.get('TAILSCALE_AUTH_KEY') || undefined);
    const issues = tailscaleSetupIssues({ authKey, hostname, hasNodeState: interactive || files.hasNodeState() });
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
    // router first: what the live router accepts decides whether serve.json may send PROXY
    const view = await readRouter(this.deps);
    const fileOptions = {
      fixedAddress: subnetIPv4 !== null,
      proxyProtocol: wantProxy && accepts(view, subnetIPv4),
    };
    const { composeService, fixedAddress } = files.ensureFiles({ ...fileOptions, preserveServe: interactive });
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
    const want = wantProxy && fixedIPv4 !== null;
    if (subnetIPv4 && !fixedAddress) {
      warnings.push(
        'The tailscale service in docker-compose.yml has no fixed address (it was added while the network had no subnet), so PROXY cannot be enabled: remove the service and run setup again to re-add it'
      );
    }
    if (want && !view.entries) warnings.push(NO_ROUTER_ENTRIES);

    const envPatch = {
      ...(input.authKey ? { TAILSCALE_AUTH_KEY: input.authKey } : {}),
      TAILSCALE_HOSTNAME: hostname,
      ...(subnetIPv4 ? { TAILSCALE_IPV4: subnetIPv4 } : {}),
      // PROXY off after it was on: the router must stop expecting the header
      ...(want
        ? { [RECEIVE]: 'true', [TRUSTED]: `${fixedIPv4}/32` }
        : isOn(env.get(RECEIVE))
          ? { [RECEIVE]: 'false', [TRUSTED]: '' }
          : {}),
    };
    const router = { view, ip: fixedIPv4, want };

    if (!interactive) await updateChangedEnv(files, env, envPatch);
    const status = interactive
      ? await registerSidecar(this.deps, { hostname, fixedIPv4: fixedIPv4 ?? undefined }, registration)
      : await startAndWait(this.deps, Boolean(authKey), reuseNodeState);
    if (interactive) {
      await updateChangedEnv(files, env, envPatch);
      files.ensureFiles(fileOptions);
    }
    const config = {
      tailscaleEnabled: true,
      ...(interactive ? { tailscaleReuseNodeState: true }
        : previouslyKeyless && input.authKey ? { tailscaleReuseNodeState: false } : {}),
    };
    const sync = await syncTailscale(this.deps, status, config, router, input.recreateRouter ?? false);
    return { ...sync, warnings: [...warnings, ...sync.warnings], composeService, fixedIPv4 };
  }
}

export class StartTailscaleUseCase {
  constructor(private readonly deps: TailscaleDeps) {}

  execute(input: TailscaleStartInput = {}): Promise<TailscaleSyncResult> {
    return runTailscaleOperation(this.deps.agent, () => this.start(input));
  }

  private async start(input: TailscaleStartInput): Promise<TailscaleSyncResult> {
    const { files } = this.deps;
    const config = files.loadConfig();
    if (!config?.tailscaleEnabled) {
      throw new TailscaleError('not_set_up', 'Tailscale is not set up: run tailscale setup first');
    }
    const env = files.readEnv();
    // keep the trusted proxy equal to the address compose gives the sidecar (TAILSCALE_IPV4)
    const ip = env.get('TAILSCALE_IPV4')?.trim() || null;
    const want = ip !== null && isOn(env.get(RECEIVE));
    if (want) await updateChangedEnv(files, env, { [TRUSTED]: `${ip}/32` });
    const view = await readRouter(this.deps);
    const warnings: string[] = [];
    if (want && !view.entries) warnings.push(NO_ROUTER_ENTRIES);
    // serve.json follows the live router: PROXY on only while it accepts the sidecar, off when PROXY is off
    files.ensureFiles({ fixedAddress: ip !== null, proxyProtocol: want && accepts(view, ip) });
    const reuseNodeState = config.tailscaleReuseNodeState === true;
    const hasKey = !reuseNodeState && Boolean(env.get('TAILSCALE_AUTH_KEY'));
    const sync = await syncTailscale(
      this.deps,
      await startAndWait(this.deps, hasKey, reuseNodeState),
      {},
      { view, ip, want },
      input.recreateRouter ?? false
    );
    return { ...sync, warnings: [...warnings, ...sync.warnings] };
  }
}

/**
 * The PROXY state that status shows (#942): on only while the live serve config
 * sends PROXY and the running router accepts the sidecar; pending while wanted otherwise.
 */
export async function tailscaleProxyState(
  deps: Pick<TailscaleDeps, 'agent' | 'files'>,
  status: Pick<TailscaleStatus, 'serveProxyProtocol'>
): Promise<{ proxyProtocol: boolean; proxyProtocolPending: boolean }> {
  const env = deps.files.readEnv();
  const ip = env.get('TAILSCALE_IPV4')?.trim() || null;
  const want = ip !== null && isOn(env.get(RECEIVE));
  const proxyProtocol = want && status.serveProxyProtocol && accepts(await readRouter(deps), ip);
  return { proxyProtocol, proxyProtocolPending: want && !proxyProtocol };
}

export class StopTailscaleUseCase {
  constructor(private readonly deps: Pick<TailscaleDeps, 'agent'>) {}

  execute(): Promise<void> {
    return runTailscaleOperation(this.deps.agent, () => this.deps.agent.stop());
  }
}

const NO_ROUTER_ENTRIES =
  'The router in docker-compose.yml has no PROXY settings (an install from before PROXY support): run `mcctl upgrade` to add the router PROXY settings, then `mcctl tailscale start`';

/** The live router and whether the root compose passes it the PROXY env. */
interface RouterView {
  live: RouterProxyEnv | null;
  entries: boolean;
}
/** What PROXY the user wants and the sidecar address the router must trust. */
interface RouterWish {
  view: RouterView;
  ip: string | null;
  want: boolean;
}

async function readRouter(deps: Pick<TailscaleDeps, 'agent' | 'files'>): Promise<RouterView> {
  return { live: await deps.agent.routerEnv(), entries: deps.files.routerHasProxyEnv() };
}

/** The running router receives PROXY and trusts exactly the sidecar address. */
function accepts(view: RouterView, ip: string | null): boolean {
  const live = view.live;
  return Boolean(ip && live?.running && live.receive && (live.trusted.includes(ip) || live.trusted.includes(`${ip}/32`)));
}

/**
 * The live router differs from what `.env` asks for. A stopped or missing
 * router reads `.env` when it starts, and without the compose entries a
 * recreate would change nothing.
 */
function routerNeedsRecreate({ view, ip, want }: RouterWish): boolean {
  if (!view.live?.running) return false;
  return want ? view.entries && !accepts(view, ip) : view.live.receive;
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

function isOnline(status: TailscaleStatus | undefined): status is TailscaleStatus & { tailnetIPv4: string; dnsName: string } {
  return status?.backendState === 'Running' && Boolean(status.tailnetIPv4 && status.dnsName);
}

function checkLoginCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TailscaleError('login_cancelled', 'Tailscale login was cancelled');
}

async function registerSidecar(
  deps: TailscaleDeps,
  settings: { hostname: string; fixedIPv4?: string },
  registration?: TailscaleRegistrationOptions,
): Promise<TailscaleStatus> {
  const { agent, files } = deps;
  const hadState = files.hasNodeState();
  const previous = await agent.status();
  if (isOnline(previous) && previous.hostname === settings.hostname) return previous;
  checkLoginCancelled(registration?.signal);
  const token = registration?.provisioningToken;
  try {
    try {
      await agent.start({
        registration: token ? { mode: 'oauth', token } : { mode: 'browser' },
        ...settings,
      });
    } catch {
      throw new TailscaleError('start_failed', 'Could not start Tailscale registration');
    }

    let status: TailscaleStatus;
    try {
      status = await waitForRegistration(deps, registration);
    } catch (error) {
      if (previous.containerStatus !== 'running' && !hadState) {
        await agent.stop().catch(() => undefined);
      }
      throw error;
    }
    await agent.completeRegistration?.();
    return status;
  } finally {
    if (token) await agent.discardRegistrationToken?.();
  }
}

async function waitForRegistration(deps: TailscaleDeps, registration?: TailscaleRegistrationOptions): Promise<TailscaleStatus> {
  const deadline = Date.now() + (deps.waitTimeoutMs ?? 8 * 60_000);
  let fingerprint: string | undefined;
  for (;;) {
    checkLoginCancelled(registration?.signal);
    const status = await deps.agent.status().catch((error: unknown) => {
      if (!(error instanceof RuntimeUnavailableError)) throw error;
      return undefined;
    });
    if (isOnline(status)) return status;
    if (status?.containerStatus === 'exited' || status?.containerStatus === 'dead') {
      throw new TailscaleError('start_failed', 'The Tailscale sidecar exited during registration');
    }
    if (status) {
      const next = JSON.stringify([status.backendState, status.authUrl]);
      if (next !== fingerprint) {
        fingerprint = next;
        registration?.onStatus?.(status);
      }
    }
    checkLoginCancelled(registration?.signal);
    if (Date.now() >= deadline) throw new TailscaleError('login_timeout', 'Tailscale registration expired. Start a new sign-in');
    await new Promise((resolve) => setTimeout(resolve, deps.pollIntervalMs ?? 2_000));
  }
}

async function startAndWait(deps: TailscaleDeps, hasKey: boolean, reuseNodeState = false): Promise<TailscaleStatus> {
  const { agent } = deps;
  // logs older than this are from an earlier run (an old key)
  const startedAt = new Date();
  try {
    if (reuseNodeState) await agent.start({ reuseNodeState: true });
    else await agent.start();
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
    if (isOnline(status)) return status;
    if (Date.now() >= deadline) {
      if (reuseNodeState) {
        throw new TailscaleError('login_timeout', 'The saved Tailscale node did not connect. If sign-in expired, run mcctl tailscale setup --login browser');
      }
      return loginFailed(agent, status, hasKey, startedAt);
    }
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
    `The sidecar did not reach Running (state: ${state})`,
    status?.authUrl
  );
}

async function syncTailscale(
  deps: TailscaleDeps,
  status: TailscaleStatus,
  configPatch: Partial<McctlConfig>,
  router: RouterWish,
  recreateRouter: boolean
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

  const routerRecreateNeeded = routerNeedsRecreate(router);
  const routerResult = await applyRouter(deps, router, routerRecreateNeeded && recreateRouter, warnings);
  const base = { status, consoleUrl, hostIps, routerRecreateNeeded, ...routerResult };

  if (hostIps.length === 0) {
    return { ...base, rerendered: [], failed: [], recreateNeeded: [], recreated: [], warnings };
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

  return { ...base, rerendered: updated, failed, recreateNeeded, recreated, warnings };
}

/**
 * Recreate the router when asked, then let serve.json send PROXY if the
 * router now accepts the sidecar (it was rendered without it before).
 */
async function applyRouter(deps: TailscaleDeps, router: RouterWish, recreate: boolean, warnings: string[]) {
  let view = router.view;
  let routerRecreated = false;
  if (recreate) {
    try {
      if (!deps.recreateRouter) throw new Error('this caller cannot recreate the router');
      await deps.recreateRouter();
      routerRecreated = true;
      view = await readRouter(deps);
      if (router.want && accepts(view, router.ip)) deps.files.ensureFiles({ fixedAddress: true, proxyProtocol: true });
    } catch (error) {
      warnings.push(`Could not recreate mc-router: ${(error as Error).message}`);
    }
  }
  const proxyProtocol = router.want && accepts(view, router.ip);
  return { routerRecreated, proxyProtocol, proxyProtocolPending: router.want && !proxyProtocol };
}
