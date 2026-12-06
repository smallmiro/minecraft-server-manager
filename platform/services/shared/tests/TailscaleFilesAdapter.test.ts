/**
 * Tailscale platform files (#898) on a temporary mcctl root.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import {
  TAILSCALE_IMAGE,
  TailscaleFilesAdapter,
  ensureTailscaleService,
  readConsolePort,
  renderTailscaleServeConfig,
} from '../src/infrastructure/adapters/TailscaleFilesAdapter.js';
import { Paths } from '../src/utils/index.js';

const TEMPLATE_LIKE = `# mcctl platform
services:
  # ---- Router ----
  router:
    image: itzg/mc-router:1.57.2   # pinned
    container_name: mc-router
    networks:
      - minecraft-net

# -----------------------------------------------------------------------------
# Networks
# -----------------------------------------------------------------------------
networks:
  minecraft-net:
    external: true
    name: \${MINECRAFT_NETWORK:-minecraft-net}
`;

let root: string;
const composePath = () => join(root, 'docker-compose.yml');
const backups = () => readdirSync(root).filter((f) => f.startsWith('docker-compose.yml.bak-'));
const service = (content: string) =>
  (yaml.load(content) as { services: Record<string, Record<string, unknown>> }).services['tailscale'];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcctl-tailscale-files-'));
});

describe('ensureTailscaleService (#898)', () => {
  it('appends the sidecar from the PoC with a fixed address, keeping the rest of the file', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    expect(ensureTailscaleService(root, { fixedAddress: true })).toBe('added');
    const content = readFileSync(composePath(), 'utf-8');
    expect(service(content)).toEqual({
      image: TAILSCALE_IMAGE,
      container_name: 'mcctl-tailscale',
      hostname: '${TAILSCALE_HOSTNAME:-mcctl}',
      labels: { 'io.mcctl.role': 'tailscale' },
      environment: {
        TS_AUTHKEY: '${TAILSCALE_AUTH_KEY:-}',
        TS_HOSTNAME: '${TAILSCALE_HOSTNAME:-mcctl}',
        TS_STATE_DIR: '/var/lib/tailscale',
        TS_USERSPACE: 'true',
        TS_SERVE_CONFIG: '/config/serve.json',
      },
      volumes: ['./tailscale/state:/var/lib/tailscale', './tailscale/config:/config:ro'],
      extra_hosts: ['host.docker.internal:host-gateway'],
      networks: { 'minecraft-net': { ipv4_address: '${TAILSCALE_IPV4:-172.28.255.254}' } },
      profiles: ['tailscale'],
      restart: 'unless-stopped',
      logging: { driver: 'json-file', options: { 'max-size': '50m', 'max-file': '5' } },
    });
    // comments and the other sections stay
    expect(content.startsWith(TEMPLATE_LIKE.split('\n# ----')[0]!)).toBe(true);
    expect(content).toContain('image: itzg/mc-router:1.57.2   # pinned');
    expect(content).toContain('# Networks\n# -----------------------------------------------------------------------------\nnetworks:');
    expect(backups()).toHaveLength(1);
    expect(readFileSync(join(root, backups()[0]!), 'utf-8')).toBe(TEMPLATE_LIKE);
  });

  it('joins minecraft-net without a fixed address when the network has no subnet', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    ensureTailscaleService(root, { fixedAddress: false });
    expect(service(readFileSync(composePath(), 'utf-8'))?.['networks']).toEqual(['minecraft-net']);
  });

  it('is idempotent: a second run changes nothing and makes no backup', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    ensureTailscaleService(root, { fixedAddress: true });
    const once = readFileSync(composePath(), 'utf-8');
    expect(ensureTailscaleService(root, { fixedAddress: true })).toBe('present');
    expect(readFileSync(composePath(), 'utf-8')).toBe(once);
    expect(backups()).toHaveLength(1);
  });

  it('keeps CRLF line endings', () => {
    const crlf = TEMPLATE_LIKE.replace(/\n/g, '\r\n');
    writeFileSync(composePath(), crlf);
    expect(ensureTailscaleService(root, { fixedAddress: true })).toBe('added');
    const content = readFileSync(composePath(), 'utf-8');
    expect(content.replace(/\r\n/g, '')).not.toContain('\n');
    expect(service(content)?.['container_name']).toBe('mcctl-tailscale');
  });

  it('refuses a file it cannot patch safely and leaves it untouched', () => {
    const flow = 'services: { router: { image: x } }\n';
    writeFileSync(composePath(), flow);
    expect(ensureTailscaleService(root, { fixedAddress: true })).toBe('refused');
    expect(readFileSync(composePath(), 'utf-8')).toBe(flow);
    expect(backups()).toHaveLength(0);
  });

  it("is 'missing' without a docker-compose.yml", () => {
    expect(ensureTailscaleService(root, { fixedAddress: true })).toBe('missing');
    expect(existsSync(composePath())).toBe(false);
  });
});

describe('renderTailscaleServeConfig (#898)', () => {
  const POC = {
    TCP: {
      '25565': { TCPForward: 'mc-router:25565', ProxyProtocol: 2 },
      '443': { HTTPS: true },
    },
    Web: {
      '${TS_CERT_DOMAIN}:443': { Handlers: { '/': { Proxy: 'http://host.docker.internal:5000' } } },
    },
  };

  it('matches the PoC serve.json with ProxyProtocol', () => {
    expect(JSON.parse(renderTailscaleServeConfig({ consolePort: 5000, proxyProtocol: true }))).toEqual(POC);
  });

  it('leaves ProxyProtocol out unless asked, and proxies to the console port', () => {
    const config = JSON.parse(renderTailscaleServeConfig({ consolePort: 5080, proxyProtocol: false }));
    expect(config.TCP['25565']).toEqual({ TCPForward: 'mc-router:25565' });
    expect(config.Web['${TS_CERT_DOMAIN}:443'].Handlers['/'].Proxy).toBe('http://host.docker.internal:5080');
  });
});

describe('readConsolePort (#898)', () => {
  it('reads the mcctl-console PORT from ecosystem.config.cjs, not the API one', () => {
    writeFileSync(
      join(root, 'ecosystem.config.cjs'),
      `module.exports = {
  apps: [
    {
      name: 'mcctl-api',
      env: {
        PORT: 5001,
      },
    },
    {
      name: 'mcctl-console',
      env: {
        NODE_ENV: 'production',
        PORT: 5080,
      },
    }
  ],
};
`
    );
    expect(readConsolePort(root)).toBe(5080);
  });

  it('is 5000 without the file or a console app', () => {
    expect(readConsolePort(root)).toBe(5000);
    writeFileSync(join(root, 'ecosystem.config.cjs'), "module.exports = { apps: [{ name: 'mcctl-api', env: { PORT: 5001 } }] };");
    expect(readConsolePort(root)).toBe(5000);
  });
});

describe('TailscaleFilesAdapter (#898)', () => {
  const files = () => new TailscaleFilesAdapter(new Paths(root));

  it('routerHasProxyEnv: both PROXY entries in the router environment (map or list), nothing else counts (#900)', () => {
    expect(files().routerHasProxyEnv()).toBe(false); // no compose file
    writeFileSync(composePath(), TEMPLATE_LIKE);
    expect(files().routerHasProxyEnv()).toBe(false);
    const withEnv = (env: string) => TEMPLATE_LIKE.replace('    container_name: mc-router\n', `    container_name: mc-router\n    environment:\n${env}`);
    writeFileSync(composePath(), withEnv('      RECEIVE_PROXY_PROTOCOL: "${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}"\n'));
    expect(files().routerHasProxyEnv()).toBe(false); // only one of the two
    writeFileSync(composePath(), withEnv('      RECEIVE_PROXY_PROTOCOL: "${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}"\n      TRUSTED_PROXIES: "${ROUTER_TRUSTED_PROXIES:-}"\n'));
    expect(files().routerHasProxyEnv()).toBe(true);
    writeFileSync(composePath(), withEnv('      - IN_DOCKER=true\n      - RECEIVE_PROXY_PROTOCOL=${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}\n      - TRUSTED_PROXIES=${ROUTER_TRUSTED_PROXIES:-}\n'));
    expect(files().routerHasProxyEnv()).toBe(true);
  });

  it('ensureFiles writes the compose service, serve.json, a 0700 state dir and the .gitignore line', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    writeFileSync(join(root, '.gitignore'), 'servers/*\n.env');
    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: false })).toEqual({ composeService: 'added', fixedAddress: true });

    const serve = JSON.parse(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8'));
    expect(serve.TCP['443']).toEqual({ HTTPS: true });
    expect(statSync(join(root, 'tailscale', 'state')).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(root, '.gitignore'), 'utf-8')).toBe('servers/*\n.env\ntailscale/\n');
  });

  it('ensureFiles is idempotent and leaves an existing state dir alone', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    writeFileSync(join(root, '.gitignore'), '/tailscale/\n');
    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true, mode: 0o755 });
    files().ensureFiles({ fixedAddress: true, proxyProtocol: true });
    const compose = readFileSync(composePath(), 'utf-8');
    const serve = readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8');

    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: true })).toEqual({ composeService: 'present', fixedAddress: true });
    expect(readFileSync(composePath(), 'utf-8')).toBe(compose);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toBe(serve);
    expect(readFileSync(join(root, '.gitignore'), 'utf-8')).toBe('/tailscale/\n');
    expect(statSync(join(root, 'tailscale', 'state')).mode & 0o777).toBe(0o755);
  });

  it('reports whether the compose service carries the fixed address; PROXY only with it', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    // added while minecraft-net had no subnet
    ensureTailscaleService(root, { fixedAddress: false });
    const compose = readFileSync(composePath(), 'utf-8');
    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: true })).toEqual({
      composeService: 'present',
      fixedAddress: false,
    });
    expect(readFileSync(composePath(), 'utf-8')).toBe(compose);
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).not.toContain('ProxyProtocol');

    writeFileSync(composePath(), TEMPLATE_LIKE);
    ensureTailscaleService(root, { fixedAddress: true });
    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: true })).toEqual({
      composeService: 'present',
      fixedAddress: true,
    });
    expect(readFileSync(join(root, 'tailscale', 'config', 'serve.json'), 'utf-8')).toContain('"ProxyProtocol": 2');
  });

  it('writes nothing else when the compose file is refused or missing', () => {
    writeFileSync(join(root, '.gitignore'), 'servers/*\n');
    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: false })).toEqual({ composeService: 'missing', fixedAddress: false });
    writeFileSync(composePath(), 'services: { router: { image: x } }\n');
    expect(files().ensureFiles({ fixedAddress: true, proxyProtocol: false })).toEqual({ composeService: 'refused', fixedAddress: false });
    expect(existsSync(join(root, 'tailscale'))).toBe(false);
    expect(readFileSync(join(root, '.gitignore'), 'utf-8')).toBe('servers/*\n');
  });

  it('appends to a CRLF .gitignore with CRLF', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    writeFileSync(join(root, '.gitignore'), 'servers/*\r\n.env');
    files().ensureFiles({ fixedAddress: false, proxyProtocol: false });
    expect(readFileSync(join(root, '.gitignore'), 'utf-8')).toBe('servers/*\r\n.env\r\ntailscale/\r\n');
  });

  it('creates no .gitignore when the root has none', () => {
    writeFileSync(composePath(), TEMPLATE_LIKE);
    files().ensureFiles({ fixedAddress: false, proxyProtocol: false });
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
  });

  it('hasNodeState is true once tailscaled.state exists', () => {
    expect(files().hasNodeState()).toBe(false);
    mkdirSync(join(root, 'tailscale', 'state'), { recursive: true });
    writeFileSync(join(root, 'tailscale', 'state', 'tailscaled.state'), '{}');
    expect(files().hasNodeState()).toBe(true);
  });

  it('reads and updates .env and .mcctl.json', async () => {
    writeFileSync(join(root, '.env'), '# keep\nHOST_IP=192.168.1.10\n');
    writeFileSync(join(root, '.mcctl.json'), JSON.stringify({ version: '1', playitEnabled: true }));
    await files().updateEnv({ TAILSCALE_HOSTNAME: 'mcctl' });
    expect(readFileSync(join(root, '.env'), 'utf-8')).toContain('# keep\nHOST_IP=192.168.1.10\n');
    expect(files().readEnv().get('TAILSCALE_HOSTNAME')).toBe('mcctl');
    files().updateConfig({ tailscaleEnabled: true });
    expect(files().loadConfig()).toEqual({ version: '1', playitEnabled: true, tailscaleEnabled: true });
  });

  it('readEnv is empty without a .env', () => {
    expect(files().readEnv().size).toBe(0);
  });
});
