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
  RuntimeUnavailableError,
  FileServerSpecRepository,
  DockerComposeRuntimeAdapter,
  resolveHostIpsAsync,
  type ITailscaleAgentPort,
  type ITailscaleFilesPort,
  type TailscaleDeps,
  type TailscaleSetupInput,
  type TailscaleSetupResult,
  type TailscaleSyncResult,
} from '@minecraft-docker/shared';
import * as p from '@clack/prompts';
import { stdinInput } from '../infrastructure/terminal-input.js';

export interface TailscaleCommandOptions {
  root?: string;
  subCommand?: 'setup' | 'start' | 'stop' | 'status';
  json?: boolean;
  authKey?: string;
  hostname?: string;
}

/** What the command drives; tests replace `tailscaleDeps.create` with fakes. */
export interface TailscaleServices {
  agent: ITailscaleAgentPort;
  files: Pick<ITailscaleFilesPort, 'readEnv' | 'loadConfig'>;
  setup: { execute(input: TailscaleSetupInput): Promise<TailscaleSetupResult> };
  start: { execute(): Promise<TailscaleSyncResult> };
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
    };
    return { agent: deps.agent, files: deps.files, setup: new SetupTailscaleUseCase(deps), start: new StartTailscaleUseCase(deps) };
  },
};

const AUTH_KEY_PAGE = 'https://login.tailscale.com/admin/settings/keys';

function printSync(result: TailscaleSyncResult): void {
  const { status } = result;
  console.log('');
  console.log(`  Console:      ${colors.cyan(result.consoleUrl)}`);
  console.log(`  Node:         ${status.hostname ?? '-'}`);
  console.log(`  Tailnet IPv4: ${status.tailnetIPv4 ?? '-'}`);
  for (const w of result.warnings) log.warn(w);
  for (const f of result.failed) log.warn(`Could not re-render ${f.server}: ${f.reason}`);
  if (result.recreateNeeded.length > 0) {
    console.log('');
    console.log('  These running servers need a recreate to get their tailnet hostname (not done automatically):');
    for (const name of result.recreateNeeded) console.log(`    ${colors.bold(`mcctl stop ${name} && mcctl start ${name}`)}`);
  }
  console.log('');
}

/** Print a use case failure; false when it is not one the command knows. */
function reportError(error: unknown): number {
  if (error instanceof TailscaleError || error instanceof RuntimeUnavailableError) {
    log.error(error.message);
    if (error instanceof TailscaleError && error.code === 'not_set_up') {
      console.log(`Run: ${colors.cyan('mcctl tailscale setup')}`);
    }
    return 1;
  }
  throw error;
}

/**
 * Run setup, prompting (masked) for the auth key once when none was given, the
 * session is a terminal and the use case says it needs one. Shared with `mcctl init`.
 * Returns the exit code.
 */
export async function runTailscaleSetup(
  services: Pick<TailscaleServices, 'setup'>,
  input: TailscaleSetupInput
): Promise<number> {
  let authKey = input.authKey;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        printSync(await services.setup.execute({ ...input, authKey }));
        return 0;
      } catch (error) {
        const needsKey =
          error instanceof TailscaleError &&
          (error.code === 'auth_key_required' || (error.code === 'invalid_input' && /auth key is required/.test(error.message)));
        if (!needsKey || authKey || attempt > 0 || !stdinInput.isTerminal) throw error;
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
 *   proxyProtocol: boolean,       // .env ROUTER_RECEIVE_PROXY_PROTOCOL
 *   online: boolean,
 *   authUrl?: string              // only while NeedsLogin
 * }
 */
async function handleStatus(services: TailscaleServices, json: boolean): Promise<number> {
  const s = await services.agent.status();
  const proxy = services.files.readEnv().get('ROUTER_RECEIVE_PROXY_PROTOCOL')?.trim().toLowerCase();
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
    proxyProtocol: proxy === 'true' || proxy === '1',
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
  console.log(`  PROXY protocol: ${yn(view.proxyProtocol)}`);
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
    switch (options.subCommand) {
      case 'setup':
        return await runTailscaleSetup(services, {
          ...(options.authKey ? { authKey: options.authKey } : {}),
          ...(options.hostname ? { hostname: options.hostname } : {}),
        });
      case 'start':
        printSync(await services.start.execute());
        return 0;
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
    if (error instanceof Error && !(error instanceof TailscaleError) && !(error instanceof RuntimeUnavailableError)) {
      log.error(error.message);
      return 1;
    }
    return reportError(error);
  }
}
