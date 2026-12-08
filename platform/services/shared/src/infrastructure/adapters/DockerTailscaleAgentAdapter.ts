/**
 * The Tailscale sidecar over the Docker CLI (#898).
 */
import type { ContainerStatus } from '../../types/index.js';
import { resolveMcctlRoot } from '../../utils/index.js';
import { execCommandAsync } from '../process.js';
import { parseRouterConfig, query, RUNTIME_QUERY_TIMEOUT_MS } from './DockerComposeRuntimeAdapter.js';
import { ROLE_LABEL } from './workloadNames.js';
import type { ITailscaleAgentPort, RouterProxyEnv, TailscaleStatus } from '../../application/ports/outbound/ITailscaleAgentPort.js';

/** compose up may pull the image; past this a hung compose is killed (#672). */
const COMPOSE_TIMEOUT_MS = 120_000;

/**
 * `start`/`stop` run `docker compose --profile tailscale` in `root` (default:
 * resolveMcctlRoot() at call time) with `env` (default: inherited). Compose
 * prefers the shell env over `.env`, so mcctl-api passes childProcessEnv().
 * The container is found by its `io.mcctl.role=tailscale` label.
 */
export class DockerTailscaleAgentAdapter implements ITailscaleAgentPort {
  constructor(
    private readonly options: { root?: string; env?: () => NodeJS.ProcessEnv; queryTimeoutMs?: number } = {}
  ) {}

  start(): Promise<void> {
    return this.compose(['up', '-d', 'tailscale']);
  }

  stop(): Promise<void> {
    return this.compose(['stop', 'tailscale']);
  }

  /** `docker compose up -d router` so a changed router env applies (#900); not part of the port. */
  recreateRouter(): Promise<void> {
    return this.compose(['up', '-d', 'router']);
  }

  async status(): Promise<TailscaleStatus> {
    const container = await this.container();
    const status: TailscaleStatus = {
      containerStatus: container?.state ?? 'not_found',
      backendState: null,
      hostname: null,
      dnsName: null,
      tailnetIPv4: null,
      certDomain: null,
      serveConfigured: false,
      serveProxyProtocol: false,
      online: false,
    };
    if (container?.state !== 'running') return status;

    const [raw, serve] = await Promise.all([
      this.query(['exec', container.name, 'tailscale', 'status', '--json']),
      this.query(['exec', container.name, 'tailscale', 'serve', 'status', '--json']),
    ]);
    const config = parseObject(serve) ?? {};
    const tcp = (config['TCP'] ?? {}) as Record<string, { ProxyProtocol?: unknown } | null>;
    return {
      ...status,
      ...parseTailscaleStatus(raw),
      serveConfigured: Object.keys(config).length > 0,
      serveProxyProtocol: Object.values(tcp).some((h) => Boolean(h?.ProxyProtocol)),
    };
  }

  async logs(tail: number, since?: Date): Promise<string> {
    const container = await this.container();
    if (!container) return '';
    const sinceArgs = since ? ['--since', since.toISOString()] : [];
    const result = await execCommandAsync('docker', ['logs', ...sinceArgs, '--tail', String(tail), container.name], {
      timeout: this.options.queryTimeoutMs ?? RUNTIME_QUERY_TIMEOUT_MS,
    });
    return [result.stdout, result.stderr].filter(Boolean).join('\n');
  }

  async networkSubnet(network: string): Promise<string | null> {
    const raw = await this.query(['network', 'inspect', network, '--format', '{{json .IPAM.Config}}'], true);
    let config: unknown;
    try {
      config = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(config)) return null;
    const subnet = config
      .map((entry: { Subnet?: unknown }) => entry?.Subnet)
      .find((s): s is string => typeof s === 'string' && s.includes('.'));
    return subnet ?? null;
  }

  async routerEnv(): Promise<RouterProxyEnv | null> {
    const router = await this.container('router');
    if (!router) return null;
    const env = parseRouterConfig(await this.query(['inspect', '--format', '{{json .Config}}', '--', router.name], true))?.env ?? {};
    return {
      running: router.state === 'running',
      receive: ['true', '1'].includes((env['RECEIVE_PROXY_PROTOCOL'] ?? '').trim().toLowerCase()),
      trusted: (env['TRUSTED_PROXIES'] ?? '').split(',').map((t) => t.trim()).filter(Boolean),
    };
  }

  /** The first container with this role label and its state; undefined when there is none. */
  private async container(role = 'tailscale'): Promise<{ name: string; state: ContainerStatus } | undefined> {
    const rows = await this.query(
      ['ps', '-a', '--filter', `label=${ROLE_LABEL}=${role}`, '--format', '{{.Names}}\t{{.State}}'],
      true
    );
    const [name, state] = rows.split('\n')[0]?.split('\t') ?? [];
    return name ? { name, state: (state?.toLowerCase() || 'not_found') as ContainerStatus } : undefined;
  }

  private query(args: string[], strict = false): Promise<string> {
    return query(args, { strict, timeoutMs: this.options.queryTimeoutMs });
  }

  private async compose(args: string[]): Promise<void> {
    const result = await execCommandAsync('docker', ['compose', '--profile', 'tailscale', ...args], {
      cwd: this.options.root ?? resolveMcctlRoot(),
      timeout: COMPOSE_TIMEOUT_MS,
      env: this.options.env?.(),
    });
    if (result.code !== 0) {
      throw new Error(result.stderr || result.stdout || `docker compose ${args.join(' ')} failed`);
    }
  }
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The node fields of `tailscale status --json`; {} when it is not JSON. */
function parseTailscaleStatus(text: string): Partial<TailscaleStatus> {
  const json = parseObject(text);
  if (!json) return {};
  const self = (json['Self'] ?? {}) as Record<string, unknown>;
  const ips = [json['TailscaleIPs'], self['TailscaleIPs']].find(Array.isArray) as unknown[] | undefined;
  const backendState = str(json['BackendState']);
  const authUrl = str(json['AuthURL']);
  return {
    backendState,
    hostname: str(self['HostName']),
    dnsName: str(self['DNSName'])?.replace(/\.$/, '') ?? null,
    tailnetIPv4: (ips ?? []).find((ip): ip is string => typeof ip === 'string' && ip.includes('.')) ?? null,
    certDomain: Array.isArray(json['CertDomains']) ? str(json['CertDomains'][0]) : null,
    online: self['Online'] === true,
    ...(backendState === 'NeedsLogin' && authUrl ? { authUrl } : {}),
  };
}
