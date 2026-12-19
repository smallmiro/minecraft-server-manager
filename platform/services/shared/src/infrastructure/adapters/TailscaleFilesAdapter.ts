/**
 * The Tailscale sidecar's platform files (#898): the compose service,
 * serve.json, the state dir and the .gitignore line.
 */
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from 'js-yaml';
import { Config, type Paths } from '../../utils/index.js';
import { atomicWriteFileSync } from '../../utils/atomic-write.js';
import { parseEnvDocument } from '../../utils/env-file.js';
import type { McctlConfig } from '../../types/index.js';
import { addComposeService } from '../compose/addComposeService.js';
import type {
  ITailscaleFilesPort,
  TailscaleComposeServiceResult,
  TailscaleFilesOptions,
  TailscaleFilesResult,
} from '../../application/ports/outbound/ITailscaleFilesPort.js';

/**
 * The sidecar image (pinned in image-pins.json, #663). Dependabot watches
 * template images only and this service is not in the template: bump it by
 * hand, then run `node scripts/pin-images.mjs unreleased`.
 */
export const TAILSCALE_IMAGE = 'tailscale/tailscale:v1.106.4';

const DEFAULT_CONSOLE_PORT = 5000;

/** The compose service from PoC #897, at a two-space service indent. */
function serviceBlock(fixedAddress: boolean): string {
  const networks = fixedAddress
    ? `    networks:
      minecraft-net:
        ipv4_address: \${TAILSCALE_IPV4:-172.28.255.254}`
    : `    networks:
      - minecraft-net`;
  return `  # ===========================================================================
  # Remote Access - Tailscale sidecar (added by tailscale setup)
  # ===========================================================================
  tailscale:
    image: ${TAILSCALE_IMAGE}
    container_name: mcctl-tailscale
    hostname: \${TAILSCALE_HOSTNAME:-mcctl}
    labels:
      io.mcctl.role: "tailscale"
    environment:
      # Only the first login needs the key; the node identity then lives in tailscale/state
      TS_AUTHKEY: \${TAILSCALE_AUTH_KEY:-}
      TS_HOSTNAME: \${TAILSCALE_HOSTNAME:-mcctl}
      TS_STATE_DIR: /var/lib/tailscale
      TS_USERSPACE: "true"
      TS_SERVE_CONFIG: /config/serve.json
    volumes:
      - ./tailscale/state:/var/lib/tailscale
      # A directory mount, so containerboot sees serve.json rewritten
      - ./tailscale/config:/config:ro
    extra_hosts:
      - "host.docker.internal:host-gateway"
${networks}
    profiles:
      - tailscale
    restart: unless-stopped
    logging:
      driver: json-file
      options:
        max-size: "50m"
        max-file: "5"
`;
}

/**
 * Add the sidecar service to `<root>/docker-compose.yml` through the
 * re-parse-checked patch, with a .bak-<stamp> backup. A file it cannot patch
 * safely is left as it is ('refused').
 */
export function ensureTailscaleService(root: string, options: { fixedAddress: boolean }): TailscaleComposeServiceResult {
  const composePath = join(root, 'docker-compose.yml');
  if (!existsSync(composePath)) return 'missing';
  const result = addComposeService(readFileSync(composePath, 'utf-8'), 'tailscale', serviceBlock(options.fixedAddress));
  if (result.skipped) return 'refused';
  if (result.changes.length === 0) return 'present';
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  copyFileSync(composePath, `${composePath}.bak-${stamp}`);
  atomicWriteFileSync(composePath, result.content);
  return 'added';
}

/** The compose file's tailscale service pins `${TAILSCALE_IPV4}` on a network (the address #900 trusts). */
function composeServiceHasFixedAddress(root: string): boolean {
  try {
    const doc = yaml.load(readFileSync(join(root, 'docker-compose.yml'), 'utf-8')) as {
      services?: { tailscale?: { networks?: unknown } };
    };
    const networks = doc?.services?.tailscale?.networks;
    if (!networks || typeof networks !== 'object' || Array.isArray(networks)) return false;
    return Object.values(networks).some(
      (n) => typeof (n as { ipv4_address?: unknown })?.ipv4_address === 'string' && (n as { ipv4_address: string }).ipv4_address.includes('TAILSCALE_IPV4')
    );
  } catch {
    return false;
  }
}

/**
 * serve.json: TCP 25565 to mc-router (PROXY v2 when asked), HTTPS 443 to the
 * console on the host. containerboot fills in `${TS_CERT_DOMAIN}`.
 */
export function renderTailscaleServeConfig(options: { consolePort: number; proxyProtocol: boolean }): string {
  const config = {
    TCP: {
      '25565': { TCPForward: 'mc-router:25565', ...(options.proxyProtocol ? { ProxyProtocol: 2 } : {}) },
      '443': { HTTPS: true },
    },
    Web: {
      '${TS_CERT_DOMAIN}:443': { Handlers: { '/': { Proxy: `http://host.docker.internal:${options.consolePort}` } } },
    },
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** The console's PORT in `<root>/ecosystem.config.cjs` (read as text, never run), else 5000. */
export function readConsolePort(root: string): number {
  let text: string;
  try {
    text = readFileSync(join(root, 'ecosystem.config.cjs'), 'utf-8');
  } catch {
    return DEFAULT_CONSOLE_PORT;
  }
  // ponytail: text match on the generated layout (name before env.PORT); a hand-reordered file falls back to 5000
  const match = /name:\s*['"]mcctl-console['"][^}]*?\bPORT:\s*['"]?(\d+)/.exec(text);
  return match ? Number(match[1]) : DEFAULT_CONSOLE_PORT;
}

export class TailscaleFilesAdapter implements ITailscaleFilesPort {
  constructor(private readonly paths: Paths) {}

  private get dir(): string {
    return join(this.paths.root, 'tailscale');
  }

  readEnv(): Map<string, string> {
    try {
      return parseEnvDocument(readFileSync(this.paths.envFile, 'utf-8')).values;
    } catch {
      return new Map();
    }
  }

  updateEnv(updates: Record<string, string>): Promise<void> {
    return new Config(this.paths).updateEnv(updates);
  }

  // mcctl creates tailscale/state as the user before the first start; only the files inside become root-owned (PoC #897)
  hasNodeState(): boolean {
    return existsSync(join(this.dir, 'state', 'tailscaled.state'));
  }

  ensureFiles(options: TailscaleFilesOptions): TailscaleFilesResult {
    const composeService = ensureTailscaleService(this.paths.root, options);
    // not an mcctl root, or one setup cannot patch: leave the rest unwritten
    if (composeService === 'missing' || composeService === 'refused') return { composeService, fixedAddress: false };
    // an existing service is never rewritten: it may predate the subnet
    const fixedAddress = composeService === 'added' ? options.fixedAddress : composeServiceHasFixedAddress(this.paths.root);

    const config = join(this.dir, 'config');
    mkdirSync(config, { recursive: true });
    const serve = renderTailscaleServeConfig({
      consolePort: readConsolePort(this.paths.root),
      proxyProtocol: options.proxyProtocol && fixedAddress,
    });
    const servePath = join(config, 'serve.json');
    if (!existsSync(servePath) || (!options.preserveServe && readFileSync(servePath, 'utf-8') !== serve)) {
      atomicWriteFileSync(servePath, serve);
    }

    // root-owned once the sidecar ran: create it only, never chmod or delete it
    const state = join(this.dir, 'state');
    if (!existsSync(state)) {
      mkdirSync(state, { recursive: true, mode: 0o700 });
      chmodSync(state, 0o700);
    }

    this.ensureGitignore();
    return { composeService, fixedAddress };
  }

  routerHasProxyEnv(): boolean {
    try {
      const doc = yaml.load(readFileSync(join(this.paths.root, 'docker-compose.yml'), 'utf-8')) as {
        services?: { router?: { environment?: unknown } };
      };
      const environment = doc?.services?.router?.environment;
      const keys = Array.isArray(environment)
        ? environment.map((e) => String(e).split('=')[0])
        : Object.keys((environment as object) ?? {});
      return ['RECEIVE_PROXY_PROTOCOL', 'TRUSTED_PROXIES'].every((k) => keys.includes(k));
    } catch {
      return false;
    }
  }

  loadConfig(): McctlConfig | null {
    return new Config(this.paths).load();
  }

  updateConfig(patch: Partial<McctlConfig>): void {
    const config = new Config(this.paths);
    config.save({ ...(config.load() ?? {}), ...patch } as McctlConfig);
  }

  /** `mcctl upgrade` never updates the root .gitignore, so setup adds the line to an existing one. */
  private ensureGitignore(): void {
    const path = join(this.paths.root, '.gitignore');
    if (!existsSync(path)) return;
    const content = readFileSync(path, 'utf-8');
    const lines = content.split(/\r?\n/).map((l) => l.trim());
    if (lines.some((l) => /^\/?tailscale\/?$/.test(l))) return;
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    appendFileSync(path, `${content === '' || content.endsWith('\n') ? '' : eol}tailscale/${eol}`);
  }
}
