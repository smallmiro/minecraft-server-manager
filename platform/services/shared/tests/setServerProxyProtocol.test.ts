/**
 * setServerProxyProtocol (#901): type rule, router version guard on enable,
 * spec through updateServerSpec, then paper-global.yml. Fakes, plus one
 * run on a temp root through the wiring cli and api use.
 */
import { describe, it, expect, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  setServerProxyProtocol,
  ProxyProtocolError,
  type ServerProxyProtocolDeps,
} from '../src/application/use-cases/setServerProxyProtocol.js';
import { ServerSpecError, type ServerSpecDocument } from '../src/domain/server-spec/ServerSpecDocument.js';
import { Paths } from '../src/utils/index.js';
import { FileServerSpecRepository } from '../src/infrastructure/adapters/server-spec/FileServerSpecRepository.js';
import { serverProxyProtocolDeps } from '../src/infrastructure/adapters/proxyProtocolFiles.js';

const base: ServerSpecDocument = {
  specVersion: 1,
  name: 'alpha',
  type: 'PAPER',
  image: 'itzg/minecraft-server:java25',
  world: { level: 'alpha', storage: 'universe' },
  routing: { customHostnames: [], autoScale: { up: true, down: true } },
  env: {},
};

function fakes(opts: { doc?: ServerSpecDocument | null; running?: string; configured?: string; paperError?: Error } = {}) {
  let stored = opts.doc === undefined ? structuredClone(base) : opts.doc;
  const deps = {
    specRepo: {
      load: vi.fn(async () => (stored ? { document: structuredClone(stored), revision: 'r1', warnings: [] } : null)),
      write: vi.fn(async (d: ServerSpecDocument) => {
        stored = structuredClone(d);
      }),
    },
    router: {
      inspectRouterAsync: vi.fn(async () => (opts.running ? { image: opts.running, env: {} } : null)),
    },
    readConfiguredRouterImage: vi.fn(async () => opts.configured),
    paperGlobalPath: (server: string) => `/srv/mc/servers/${server}/data/config/paper-global.yml`,
    setPaperGlobalProxyProtocol: vi.fn(async () => {
      if (opts.paperError) throw opts.paperError;
      return true;
    }),
  };
  return { deps, typed: deps as unknown as ServerProxyProtocolDeps, stored: () => stored };
}

describe('setServerProxyProtocol: enable', () => {
  it('writes routing.proxyProtocol, then paper-global.yml, and says the container must be recreated', async () => {
    const f = fakes({ running: 'itzg/mc-router:1.57.2', configured: 'itzg/mc-router:1.57.2' });
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(f.stored()!.routing.proxyProtocol).toBe(true);
    expect(f.deps.setPaperGlobalProxyProtocol).toHaveBeenCalledWith('/srv/mc/servers/alpha/data/config/paper-global.yml', true);
    expect(f.deps.specRepo.write.mock.invocationCallOrder[0]).toBeLessThan(
      f.deps.setPaperGlobalProxyProtocol.mock.invocationCallOrder[0]!
    );
    expect(result).toEqual({
      server: 'alpha',
      enabled: true,
      changed: true,
      paperGlobalPath: '/srv/mc/servers/alpha/data/config/paper-global.yml',
      recreateRequired: true,
    });
  });

  it('refuses a type without PROXY protocol as invalid_spec before asking the router', async () => {
    const f = fakes({ doc: { ...base, type: 'FABRIC' }, running: 'itzg/mc-router:1.57.2' });
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServerSpecError);
    expect(error).toMatchObject({
      code: 'invalid_spec',
      message: "Cannot enable PROXY protocol for 'alpha': PROXY protocol is supported only for PAPER, PURPUR and FOLIA servers (type is FABRIC)",
      issues: [{ path: 'routing.proxyProtocol', message: expect.stringContaining('PAPER, PURPUR and FOLIA') }],
    });
    expect(f.deps.router.inspectRouterAsync).not.toHaveBeenCalled();
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
    expect(f.deps.setPaperGlobalProxyProtocol).not.toHaveBeenCalled();
  });

  it.each([
    ['itzg/mc-router:1.47.1', 'itzg/mc-router:1.57.2', 'itzg/mc-router:1.47.1'],
    [undefined, 'itzg/mc-router:1.55.0', 'itzg/mc-router:1.55.0'],
  ])('refuses an old router (running %s, configured %s) and writes nothing', async (running, configured, image) => {
    const f = fakes({ running, configured });
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProxyProtocolError);
    expect(error).toMatchObject({ code: 'router_too_old', server: 'alpha' });
    expect((error as Error).message).toBe(
      `mc-router ${image} is older than 1.56.0, which PROXY protocol needs; run mcctl upgrade first, ` +
        "otherwise players could not connect to 'alpha'"
    );
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
    expect(f.deps.setPaperGlobalProxyProtocol).not.toHaveBeenCalled();
  });

  it('refuses when no router image is known', async () => {
    const f = fakes();
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'router_version_unknown' });
    expect((error as Error).message).toMatch(/cannot determine the mc-router version.*run mcctl upgrade first/i);
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
  });

  it('does not write the spec again when it is already on, but still sets paper-global.yml', async () => {
    const f = fakes({ doc: { ...base, routing: { ...base.routing, proxyProtocol: true } }, configured: 'itzg/mc-router:latest' });
    f.deps.setPaperGlobalProxyProtocol.mockResolvedValueOnce(false);
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
    expect(f.deps.setPaperGlobalProxyProtocol).toHaveBeenCalledWith(expect.any(String), true);
    expect(result.changed).toBe(false);
  });

  it('says the spec was written but paper-global.yml was not, and how to fix it', async () => {
    const cause = new Error('EACCES: permission denied');
    const f = fakes({ configured: 'itzg/mc-router:1.57.2', paperError: cause });
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProxyProtocolError);
    expect(error).toMatchObject({ code: 'paper_global_failed', server: 'alpha', cause });
    expect((error as Error).message).toBe(
      "servers/alpha/server.yaml now has routing.proxyProtocol: true, but " +
        '/srv/mc/servers/alpha/data/config/paper-global.yml was not updated (EACCES: permission denied). ' +
        'Fix that and run the command again, or set proxies.proxy-protocol: true in that file by hand'
    );
    expect(f.stored()!.routing.proxyProtocol).toBe(true);
  });

  it('rejects not_found for an unknown server', async () => {
    const f = fakes({ doc: null, configured: 'itzg/mc-router:1.57.2' });
    await expect(setServerProxyProtocol(f.typed, 'alpha', true)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('setServerProxyProtocol: disable', () => {
  it('removes the field and sets paper-global.yml to false without asking the router', async () => {
    const f = fakes({ doc: { ...base, type: 'FABRIC', routing: { ...base.routing, proxyProtocol: true } } });
    f.deps.router.inspectRouterAsync.mockRejectedValue(new Error('must not be asked'));
    const result = await setServerProxyProtocol(f.typed, 'alpha', false);
    expect(f.stored()!.routing).not.toHaveProperty('proxyProtocol');
    expect(f.deps.readConfiguredRouterImage).not.toHaveBeenCalled();
    expect(f.deps.setPaperGlobalProxyProtocol).toHaveBeenCalledWith(expect.any(String), false);
    expect(result).toMatchObject({ enabled: false, changed: true });
  });
});

describe('setServerProxyProtocol with serverProxyProtocolDeps on a temp root', () => {
  it('renders the compose and writes paper-global.yml; turning it off renders the compose of before', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcctl-proxy-uc-'));
    try {
      const template = join(dirname(fileURLToPath(import.meta.url)), '../../cli/templates');
      const dir = join(root, 'servers', 'alpha');
      mkdirSync(join(root, 'worlds', 'alpha'), { recursive: true });
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(root, 'servers', 'global.env'), 'TZ\nEXTRA_ARGS\n');
      writeFileSync(join(root, '.env'), 'HOST_IPS=192.168.1.10\n'); // no host address probe
      writeFileSync(join(root, 'docker-compose.yml'), readFileSync(join(template, 'docker-compose.yml'), 'utf-8'));
      writeFileSync(
        join(dir, 'docker-compose.yml'),
        readFileSync(join(template, 'servers/_template/docker-compose.yml'), 'utf-8').replace(/mc-template/g, 'mc-alpha')
      );
      writeFileSync(
        join(dir, 'config.env'),
        readFileSync(join(template, 'servers/_template/config.env'), 'utf-8').replace(/^LEVEL=.*$/m, 'LEVEL=alpha')
      );
      const paths = new Paths(root);
      const repo = new FileServerSpecRepository(paths);
      const loaded = (await repo.load('alpha'))!;
      await repo.write(loaded.document, { expectedRevision: loaded.revision });
      const composeBefore = readFileSync(join(dir, 'docker-compose.yml'), 'utf-8');
      const deps = serverProxyProtocolDeps(paths, repo, { inspectRouterAsync: async () => null });

      const on = await setServerProxyProtocol(deps, 'alpha', true);
      expect(on.paperGlobalPath).toBe(join(dir, 'data', 'config', 'paper-global.yml'));
      expect(readFileSync(on.paperGlobalPath, 'utf-8')).toBe('proxies:\n  proxy-protocol: true\n');
      expect(readFileSync(join(dir, 'docker-compose.yml'), 'utf-8')).toContain('mc-router.proxyProtocol: "true"');

      await setServerProxyProtocol(deps, 'alpha', false);
      expect(readFileSync(on.paperGlobalPath, 'utf-8')).toBe('proxies:\n  proxy-protocol: false\n');
      expect(readFileSync(join(dir, 'docker-compose.yml'), 'utf-8').replace(/^#.*\n/, '')).toBe(
        composeBefore.replace(/^#.*\n/, '')
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
