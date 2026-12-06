/**
 * PROXY protocol files (#901): proxies.proxy-protocol in a server's
 * paper-global.yml (comments kept) and the mc-router image of the platform
 * docker-compose.yml. Temp directories only.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Paths } from '../src/utils/index.js';
import {
  paperGlobalPath,
  readComposeRouterImage,
  setPaperGlobalProxyProtocol,
} from '../src/infrastructure/adapters/proxyProtocolFiles.js';

let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcctl-proxy-files-'));
  file = paperGlobalPath(new Paths(root), 'survival');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const PAPER_GLOBAL = `# This is the global configuration file for Paper.
_version: 29
proxies:
  bungee-cord:
    online-mode: true
  # PROXY protocol
  proxy-protocol: false
  velocity:
    enabled: false
    secret: ''
unsupported-settings:
  allow-headless-pistons: false
`;

describe('paperGlobalPath', () => {
  it('is servers/<name>/data/config/paper-global.yml', () => {
    expect(file).toBe(join(root, 'servers', 'survival', 'data', 'config', 'paper-global.yml'));
  });
});

describe('setPaperGlobalProxyProtocol', () => {
  it('creates a minimal file (and its directory) for true when missing', async () => {
    expect(await setPaperGlobalProxyProtocol(file, true)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe('proxies:\n  proxy-protocol: true\n');
  });

  it('does nothing for false when missing', async () => {
    expect(await setPaperGlobalProxyProtocol(file, false)).toBe(false);
    expect(existsSync(dirname(file))).toBe(false);
  });

  it('changes only the key, keeping every other line and comment', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PAPER_GLOBAL);
    expect(await setPaperGlobalProxyProtocol(file, true)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe(PAPER_GLOBAL.replace('proxy-protocol: false', 'proxy-protocol: true'));
    expect(await setPaperGlobalProxyProtocol(file, false)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe(PAPER_GLOBAL);
  });

  it('adds the key to a file without it', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '# comment\n_version: 29\n');
    await setPaperGlobalProxyProtocol(file, true);
    expect(readFileSync(file, 'utf-8')).toBe('# comment\n_version: 29\nproxies:\n  proxy-protocol: true\n');
  });

  it('does not rewrite a file that already has the value', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PAPER_GLOBAL);
    expect(await setPaperGlobalProxyProtocol(file, false)).toBe(false);
  });

  it.each([
    ['null', 'proxies:\n'],
    ['scalar', 'proxies: 5\n'],
  ])('replaces a %s proxies with a map, keeping the rest', async (_name, proxies) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `# comment\n_version: 29\n${proxies}unsupported-settings:\n  allow-headless-pistons: false\n`);
    expect(await setPaperGlobalProxyProtocol(file, true)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe(
      '# comment\n_version: 29\nproxies:\n  proxy-protocol: true\nunsupported-settings:\n  allow-headless-pistons: false\n'
    );
  });

  it('turns it off on a null proxies', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '_version: 29\nproxies:\n');
    expect(await setPaperGlobalProxyProtocol(file, false)).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe('_version: 29\nproxies:\n  proxy-protocol: false\n');
  });

  it('refuses a document that is not a mapping and leaves it as it is', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '- a\n- b\n');
    await expect(setPaperGlobalProxyProtocol(file, true)).rejects.toThrow(/paper-global\.yml is not a YAML mapping/);
    expect(readFileSync(file, 'utf-8')).toBe('- a\n- b\n');
  });

  it('refuses a file that does not parse and leaves it as it is', async () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'proxies: [\n');
    await expect(setPaperGlobalProxyProtocol(file, true)).rejects.toThrow(/paper-global\.yml/);
    expect(readFileSync(file, 'utf-8')).toBe('proxies: [\n');
  });
});

describe('readComposeRouterImage', () => {
  const compose = () => join(root, 'docker-compose.yml');

  it('reads services.mc-router.image of the bundled platform compose', async () => {
    const template = join(dirname(fileURLToPath(import.meta.url)), '../../cli/templates/docker-compose.yml');
    writeFileSync(compose(), readFileSync(template, 'utf-8'));
    expect(await readComposeRouterImage(compose())).toMatch(/^itzg\/mc-router:\d+\.\d+\.\d+$/);
  });

  it('is undefined when the file is missing, does not parse or has no router', async () => {
    expect(await readComposeRouterImage(compose())).toBeUndefined();
    writeFileSync(compose(), 'services: [\n');
    expect(await readComposeRouterImage(compose())).toBeUndefined();
    writeFileSync(compose(), 'services:\n  other:\n    image: x\n');
    expect(await readComposeRouterImage(compose())).toBeUndefined();
  });

  it('finds the router by container_name mc-router under another service key', async () => {
    writeFileSync(compose(), 'services:\n  proxy:\n    container_name: mc-router\n    image: itzg/mc-router:1.47.1\n');
    expect(await readComposeRouterImage(compose())).toBe('itzg/mc-router:1.47.1');
  });
});
