/**
 * The Tailscale sidecar over the Docker CLI (#898).
 */
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ContainerStatus } from '../../types/index.js';
import { Paths, resolveMcctlRoot } from '../../utils/index.js';
import { acquireFileLock } from '../backup/lock.js';
import { execCommandAsync } from '../process.js';
import { parseRouterConfig, query, RUNTIME_QUERY_TIMEOUT_MS } from './DockerComposeRuntimeAdapter.js';
import { ROLE_LABEL } from './workloadNames.js';
import type { ITailscaleAgentPort, RouterProxyEnv, TailscaleAgentStartOptions, TailscaleStatus } from '../../application/ports/outbound/ITailscaleAgentPort.js';

/** compose up may pull the image; past this a hung compose is killed (#672). */
const COMPOSE_TIMEOUT_MS = 120_000;
const REGISTRATION_MOUNT = '/run/mcctl-registration';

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

  private get registrationDirectory(): string {
    return join(this.options.root ?? resolveMcctlRoot(), 'tailscale', '.mcctl-oauth-registration');
  }

  async discardRegistrationToken(): Promise<void> {
    await rm(join(this.registrationDirectory, 'auth-key'), { force: true });
    // Docker still needs the empty bind source when it restarts the registered container.
  }

  async acquireOperation(): Promise<(() => Promise<void>) | null> {
    const root = this.options.root ?? resolveMcctlRoot();
    const lock = await acquireFileLock(join(root, '.tailscale-operation.lock'), 'tailscale');
    if (!lock.ok) return null;
    try {
      await this.discardRegistrationToken();
      return lock.release;
    } catch (error) {
      await lock.release();
      throw error;
    }
  }

  async start(options?: TailscaleAgentStartOptions): Promise<void> {
    const registration = options?.registration;
    if (!registration && !options?.reuseNodeState) return this.compose(['up', '-d', 'tailscale']);

    const usesToken = registration?.mode === 'oauth';
    if (usesToken) {
      await mkdir(this.registrationDirectory, { recursive: true, mode: 0o700 });
      await writeFile(join(this.registrationDirectory, 'auth-key'), registration.token, { mode: 0o600, flag: 'wx' });
    }
    const override = {
      services: {
        tailscale: {
          environment: {
            TS_AUTHKEY: usesToken ? `file:${REGISTRATION_MOUNT}/auth-key` : '',
            TS_AUTH_KEY: '', TS_CLIENT_ID: '', TS_CLIENT_SECRET: '',
            TS_ID_TOKEN: '', TS_AUDIENCE: '', TS_AUTH_ONCE: 'true',
            ...(registration ? { TS_BOOT_TIMEOUT: '10m' } : {}),
          },
          ...(usesToken ? { volumes: [{ type: 'bind', source: this.registrationDirectory, target: REGISTRATION_MOUNT, read_only: true }] } : {}),
          restart: registration ? 'no' : 'unless-stopped',
        },
      },
    };
    const cwd = this.options.root ?? resolveMcctlRoot();
    const env = this.options.env?.() ?? process.env;
    const separator = env.COMPOSE_PATH_SEPARATOR ?? (process.platform === 'win32' ? ';' : ':');
    const configured = env.COMPOSE_FILE ?? '';
    const files = configured ? configured.split(separator).filter(Boolean) : [new Paths(cwd).composeFile];
    if (!configured) {
      const optional = ['compose.override.yml', 'compose.override.yaml', 'docker-compose.override.yml', 'docker-compose.override.yaml']
        .find((name) => existsSync(join(cwd, name)));
      if (optional) files.push(optional);
    }
    return this.compose(['up', '-d', 'tailscale'], {
      input: JSON.stringify(override),
      files,
      env: {
        ...env,
        ...(options?.hostname ? { TAILSCALE_HOSTNAME: options.hostname } : {}),
        ...(options?.fixedIPv4 ? { TAILSCALE_IPV4: options.fixedIPv4 } : {}),
      },
    });
  }

  async completeRegistration(): Promise<void> {
    const container = await this.container();
    if (!container || container.state !== 'running') {
      throw new Error('The registered Tailscale sidecar is no longer running');
    }
    await this.query(['update', '--restart', 'unless-stopped', container.name], true);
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

  private async compose(
    args: string[],
    options?: { input: string; files: string[]; env: NodeJS.ProcessEnv },
  ): Promise<void> {
    const override = options ? [...options.files.flatMap((file) => ['-f', file]), '-f', '-'] : [];
    const result = await execCommandAsync('docker', ['compose', ...override, '--profile', 'tailscale', ...args], {
      cwd: this.options.root ?? resolveMcctlRoot(),
      timeout: COMPOSE_TIMEOUT_MS,
      env: options?.env ?? this.options.env?.(),
      input: options?.input,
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
