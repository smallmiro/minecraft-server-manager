import {
  Paths,
  log,
  colors,
  DockerTailscaleAgentAdapter,
  TailscaleFilesAdapter,
  SetupTailscaleUseCase,
  StartTailscaleUseCase,
  StopTailscaleUseCase,
  TailscaleError,
  tailscaleProxyState,
  FileServerSpecRepository,
  DockerComposeRuntimeAdapter,
  resolveHostIpsAsync,
  type ITailscaleAgentPort,
  type ITailscaleFilesPort,
  type TailscaleDeps,
  type TailscaleSetupInput,
  type TailscaleRegistrationOptions,
  type TailscaleSetupResult,
  type TailscaleStartInput,
  type TailscaleSyncResult,
} from '@minecraft-docker/shared';
import * as p from '@clack/prompts';
import { stdinInput } from '../infrastructure/terminal-input.js';
import { recreateRouterService } from '../infrastructure/compose-project.js';

export interface TailscaleCommandOptions {
  root?: string;
  subCommand?: 'setup' | 'start' | 'stop' | 'status';
  json?: boolean;
  authKey?: string;
  login?: string;
  hostname?: string;
  /** Send no PROXY protocol: `--no-proxy-protocol`. */
  noProxyProtocol?: boolean;
  /** Recreate mc-router without asking when its env changed: `--recreate-router`. */
  recreateRouter?: boolean;
}

/** What the command drives; tests replace `tailscaleDeps.create` with fakes. */
export interface TailscaleServices {
  agent: ITailscaleAgentPort;
  files: ITailscaleFilesPort;
  setup: { execute(input: TailscaleSetupInput, registration?: TailscaleRegistrationOptions): Promise<TailscaleSetupResult> };
  start: { execute(input?: TailscaleStartInput): Promise<TailscaleSyncResult> };
}

export const tailscaleDeps = {
  create(paths: Paths): TailscaleServices {
    const runtime = new DockerComposeRuntimeAdapter({ root: paths.root });
    const deps: TailscaleDeps = {
      agent: new DockerTailscaleAgentAdapter({ root: paths.root }),
      files: new TailscaleFilesAdapter(paths),
      specs: new FileServerSpecRepository(paths, undefined, runtime),
      runtime,
      detectHostIps: () => resolveHostIpsAsync(paths),
      recreateRouter: async () => recreateRouterService(paths.root),
    };
    return {
      agent: deps.agent,
      files: deps.files,
      setup: new SetupTailscaleUseCase(deps),
      start: new StartTailscaleUseCase(deps),
    };
  },
};

const AUTH_KEY_PAGE = 'https://login.tailscale.com/admin/settings/keys';

function proxyLabel(s: { proxyProtocol: boolean; proxyProtocolPending: boolean }): string {
  return s.proxyProtocol ? colors.green('on') : s.proxyProtocolPending ? colors.yellow('waiting for mc-router') : colors.dim('off');
}

function printSync(result: TailscaleSyncResult): void {
  const { status } = result;
  console.log('');
  console.log(`  Console:      ${colors.cyan(result.consoleUrl)}`);
  console.log(`  Node:         ${status.hostname ?? '-'}`);
  console.log(`  Tailnet IPv4: ${status.tailnetIPv4 ?? '-'}`);
  console.log(`  PROXY protocol: ${proxyLabel(result)}`);
  for (const w of result.warnings) log.warn(w);
  for (const f of result.failed) log.warn(`Could not re-render ${f.server}: ${f.reason}`);
  if (result.recreated.length > 0) {
    console.log('');
    console.log(`  Recreated (not running, no player affected): ${result.recreated.join(', ')}`);
  }
  if (result.recreateNeeded.length > 0) {
    console.log('');
    console.log('  These running servers need a recreate to get their tailnet hostname (not done automatically):');
    for (const name of result.recreateNeeded) console.log(`    ${colors.bold(`mcctl stop ${name} && mcctl start ${name}`)}`);
  }
  console.log('');
}

const RECREATE_COMMAND = 'docker compose up -d router';

/**
 * mc-router reads its env at start. When the live router needs a recreate:
 * `explicit` (--recreate-router) never asks, a terminal asks once and then
 * runs `rerun` (the use case with recreateRouter, which also re-renders
 * serve.json with PROXY), else the command is printed. Never fails the run.
 */
async function routerStep(
  result: TailscaleSyncResult,
  terminal: { isTerminal: boolean },
  rerun: () => Promise<TailscaleSyncResult>,
  explicit: boolean
): Promise<void> {
  let final = result;
  if (!result.routerRecreated && result.routerRecreateNeeded && !explicit && terminal.isTerminal) {
    const yes = await p.confirm({
      message: 'Recreate mc-router now? Connected players are dropped for a few seconds',
      initialValue: true,
    });
    if (yes === true) {
      try {
        final = await rerun();
        for (const w of final.warnings.filter((w) => !result.warnings.includes(w))) log.warn(w);
      } catch (error) {
        log.warn(`Could not recreate mc-router: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  if (final.routerRecreated) {
    log.info(`mc-router was recreated${final.proxyProtocol ? ': PROXY protocol is on' : ''}`);
    return;
  }
  if (final.routerRecreateNeeded) {
    console.log(`  mc-router must be recreated to apply the PROXY protocol settings: ${colors.bold(RECREATE_COMMAND)}`);
    console.log(`  (in the mcctl root; connected players are dropped for a few seconds), then ${colors.bold('mcctl tailscale start')}`);
  } else if (final.proxyProtocolPending && !final.warnings.some((w) => w.includes('mcctl upgrade'))) {
    console.log(`  PROXY protocol waits for mc-router: start it, then run ${colors.bold('mcctl tailscale start')}`);
  }
}

/** Print a failure and return the exit code 1; every error ends here so init never crashes on one. */
function reportError(error: unknown): number {
  if (error instanceof TailscaleError && error.code === 'auth_key_invalid') {
    log.error('Tailscale rejected the auth key (invalid or expired): create a new one');
    return 1;
  }
  log.error(error instanceof Error ? error.message : String(error));
  if (error instanceof TailscaleError && error.authUrl) {
    console.log(`  Log in at: ${colors.cyan(error.authUrl)}`);
  }
  if (error instanceof TailscaleError && error.code === 'not_set_up') {
    console.log(`Run: ${colors.cyan('mcctl tailscale setup')}`);
  }
  return 1;
}

/**
 * Run setup, prompting (masked) for the auth key once when none was given, the
 * session is a terminal and the use case needs a key or rejected the stored one.
 * Shared with `mcctl init`.
 * Returns the exit code.
 */
export async function runTailscaleSetup(
  services: Pick<TailscaleServices, 'setup'>,
  input: TailscaleSetupInput,
  terminal: { isTerminal: boolean } = stdinInput,
  /** `routerHint: false` skips the router step (init: the router is not running yet). */
  options: { routerHint?: boolean } = {}
): Promise<number> {
  const controller = input.login === 'browser' ? new AbortController() : undefined;
  const cancel = () => controller?.abort();
  if (controller) process.on('SIGINT', cancel);
  const execute = (request: TailscaleSetupInput) => controller
    ? services.setup.execute(request, {
        signal: controller.signal,
        onStatus(status) {
          if (status.authUrl) console.log(`Open this Tailscale login link in a browser: ${colors.cyan(status.authUrl)}`);
          if (status.backendState === 'NeedsMachineAuth') log.info('Approve this device in the Tailscale admin console.');
        },
      })
    : services.setup.execute(request);
  let authKey = input.authKey;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await execute({ ...input, authKey });
        printSync(result);
        if (options.routerHint !== false) {
          await routerStep(result, terminal, () => execute({ ...input, authKey, recreateRouter: true }), input.recreateRouter === true);
        }
        return 0;
      } catch (error) {
        const needsKey =
          error instanceof TailscaleError &&
          (error.code === 'auth_key_required' || (error.code === 'invalid_input' && /auth key is required/.test(error.message)));
        const rejectedStoredKey = error instanceof TailscaleError && error.code === 'auth_key_invalid';
        if ((!needsKey && !rejectedStoredKey) || controller || authKey || attempt > 0 || !terminal.isTerminal) throw error;
        if (rejectedStoredKey) reportError(error);
        console.log(`  Create an auth key at ${colors.cyan(AUTH_KEY_PAGE)}`);
        console.log('  Prerequisites: MagicDNS and HTTPS Certificates enabled in the tailnet; a tagged, reusable-off key is recommended.');
        const typed = await p.password({ message: 'Tailscale auth key (tskey-...)', mask: '•' });
        if (p.isCancel(typed)) {
          p.cancel('Setup cancelled');
          return 1;
        }
        authKey = (typed as string).trim();
      }
    }
  } catch (error) {
    return reportError(error);
  } finally {
    if (controller) process.off('SIGINT', cancel);
  }
}

/**
 * `mcctl tailscale status --json` (stable shape):
 * {
 *   setUp: boolean,               // .mcctl.json tailscaleEnabled
 *   container: string,            // running | exited | not_found | ...
 *   backendState: string|null,    // Running, NeedsLogin, ...
 *   node: string|null,            // tailnet host name
 *   dnsName: string|null,         // MagicDNS name
 *   tailnetIPv4: string|null,
 *   consoleUrl: string|null,      // https://<dnsName>
 *   httpsCertificates: boolean,   // tailnet HTTPS enabled
 *   serveConfigured: boolean,
 *   proxyProtocol: boolean,       // wanted in .env, serve sends it AND the running router accepts the sidecar
 *   proxyProtocolPending: boolean, // wanted, but not active yet
 *   online: boolean,
 *   authUrl?: string              // only while NeedsLogin
 * }
 */
async function handleStatus(services: TailscaleServices, json: boolean): Promise<number> {
  const s = await services.agent.status();
  const proxy = await tailscaleProxyState(services, s);
  const view = {
    setUp: services.files.loadConfig()?.tailscaleEnabled === true,
    container: s.containerStatus,
    backendState: s.backendState,
    node: s.hostname,
    dnsName: s.dnsName,
    tailnetIPv4: s.tailnetIPv4,
    consoleUrl: s.dnsName ? `https://${s.dnsName}` : null,
    httpsCertificates: s.certDomain !== null,
    serveConfigured: s.serveConfigured,
    ...proxy,
    online: s.online,
    ...(s.authUrl ? { authUrl: s.authUrl } : {}),
  };
  if (json) {
    console.log(JSON.stringify(view, null, 2));
    return 0;
  }
  const yn = (v: boolean) => (v ? colors.green('on') : colors.dim('off'));
  console.log('');
  console.log(colors.bold('=== Tailscale Status ==='));
  console.log('');
  console.log(`  Container:     ${view.container}`);
  console.log(`  Backend:       ${view.backendState ?? '-'}`);
  console.log(`  Node:          ${view.node ?? '-'}`);
  console.log(`  Tailnet IPv4:  ${view.tailnetIPv4 ?? '-'}`);
  console.log(`  MagicDNS:      ${view.dnsName ?? '-'}`);
  console.log(`  Console:       ${view.consoleUrl ?? '-'}`);
  console.log(`  HTTPS certs:   ${yn(view.httpsCertificates)}`);
  console.log(`  Serve:         ${yn(view.serveConfigured)}`);
  console.log(`  PROXY protocol: ${proxyLabel(view)}`);
  if (view.proxyProtocolPending) console.log(`  PROXY protocol is not active yet: run ${colors.bold('mcctl tailscale start')}, which turns it on or says what mc-router needs`);
  if (view.authUrl) console.log(`  Log in at:     ${colors.cyan(view.authUrl)}`);
  console.log('');
  return 0;
}

export async function tailscaleCommand(options: TailscaleCommandOptions): Promise<number> {
  const paths = new Paths(options.root);
  if (!paths.isInitialized()) {
    log.error('Platform not initialized. Run: mcctl init');
    return 1;
  }
  const services = tailscaleDeps.create(paths);
  try {
    if (options.login !== undefined && (options.login !== 'browser' || options.subCommand !== 'setup')) {
      throw new TailscaleError('invalid_input', 'Use --login browser with mcctl tailscale setup');
    }
    switch (options.subCommand) {
      case 'setup':
        return await runTailscaleSetup(services, {
          ...(options.authKey ? { authKey: options.authKey } : {}),
          ...(options.login === 'browser' ? { login: 'browser' as const } : {}),
          ...(options.hostname ? { hostname: options.hostname } : {}),
          ...(options.noProxyProtocol ? { proxyProtocol: false } : {}),
          ...(options.recreateRouter ? { recreateRouter: true } : {}),
        });
      case 'start': {
        const explicit = options.recreateRouter === true;
        const result = await services.start.execute(explicit ? { recreateRouter: true } : {});
        printSync(result);
        await routerStep(result, stdinInput, () => services.start.execute({ recreateRouter: true }), explicit);
        return 0;
      }
      case 'stop':
        await new StopTailscaleUseCase({ agent: services.agent }).execute();
        log.info('Tailscale sidecar stopped');
        return 0;
      case 'status':
        return await handleStatus(services, options.json === true);
      default:
        log.error('Usage: mcctl tailscale <setup|start|stop|status>');
        return 1;
    }
  } catch (error) {
    return reportError(error);
  }
}
