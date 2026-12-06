/**
 * setServerProxyProtocol (#901): type rule, router version guard on enable,
 * paper-global.yml prepared first, spec through updateServerSpec, then
 * paper-global.yml written (spec rolled back if that fails). Fakes, plus one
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
import type { ContainerStatus } from '../src/types/index.js';
import type { RuntimeActionResult } from '../src/application/ports/outbound/IContainerRuntimePort.js';

const base: ServerSpecDocument = {
  specVersion: 1,
  name: 'alpha',
  type: 'PAPER',
  image: 'itzg/minecraft-server:java25',
  world: { level: 'alpha', storage: 'universe' },
  routing: { customHostnames: [], autoScale: { up: true, down: true } },
  env: {},
};

type FakeOpts = {
  doc?: ServerSpecDocument | null;
  running?: string;
  configured?: string;
  prepareError?: Error;
  writeError?: Error;
  status?: ContainerStatus;
  labels?: Record<string, string>;
};

function fakes(opts: FakeOpts = {}) {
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
      getLabelsAsync: vi.fn(async (_name: string): Promise<Record<string, string>> => opts.labels ?? {}),
    },
    runtime: {
      getStatusAsync: vi.fn(async (_name: string): Promise<ContainerStatus> => opts.status ?? 'not_created'),
      recreate: vi.fn(async (_name: string): Promise<RuntimeActionResult> => ({ success: true })),
    },
    readConfiguredRouterImage: vi.fn(async () => opts.configured),
    paperGlobalPath: (server: string) => `/srv/mc/servers/${server}/data/config/paper-global.yml`,
    preparePaperGlobalProxyProtocol: vi.fn(async (_file: string, enabled: boolean): Promise<string | undefined> => {
      if (opts.prepareError) throw opts.prepareError;
      return `proxy-protocol: ${enabled}\n`;
    }),
    writePaperGlobal: vi.fn(async (_file: string, _content: string) => {
      if (opts.writeError) throw opts.writeError;
    }),
  };
  return { deps, typed: deps as unknown as ServerProxyProtocolDeps, stored: () => stored };
}

describe('setServerProxyProtocol: enable', () => {
  it('writes routing.proxyProtocol, then paper-global.yml; with no container yet nothing is left to recreate', async () => {
    const f = fakes({ running: 'itzg/mc-router:1.57.2', configured: 'itzg/mc-router:1.57.2' });
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(f.stored()!.routing.proxyProtocol).toBe(true);
    expect(f.deps.preparePaperGlobalProxyProtocol).toHaveBeenCalledWith('/srv/mc/servers/alpha/data/config/paper-global.yml', true);
    expect(f.deps.writePaperGlobal).toHaveBeenCalledWith('/srv/mc/servers/alpha/data/config/paper-global.yml', 'proxy-protocol: true\n');
    expect(f.deps.preparePaperGlobalProxyProtocol.mock.invocationCallOrder[0]).toBeLessThan(
      f.deps.specRepo.write.mock.invocationCallOrder[0]!
    );
    expect(f.deps.specRepo.write.mock.invocationCallOrder[0]).toBeLessThan(
      f.deps.writePaperGlobal.mock.invocationCallOrder[0]!
    );
    expect(result).toEqual({
      server: 'alpha',
      enabled: true,
      changed: true,
      paperGlobalPath: '/srv/mc/servers/alpha/data/config/paper-global.yml',
      recreated: false,
      recreateRequired: false,
    });
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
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
    expect(f.deps.preparePaperGlobalProxyProtocol).not.toHaveBeenCalled();
    expect(f.deps.writePaperGlobal).not.toHaveBeenCalled();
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
    expect(f.deps.preparePaperGlobalProxyProtocol).not.toHaveBeenCalled();
    expect(f.deps.writePaperGlobal).not.toHaveBeenCalled();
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
    f.deps.preparePaperGlobalProxyProtocol.mockResolvedValueOnce(undefined);
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
    expect(f.deps.preparePaperGlobalProxyProtocol).toHaveBeenCalledWith(expect.any(String), true);
    expect(f.deps.writePaperGlobal).not.toHaveBeenCalled();
    expect(result.changed).toBe(false);
  });

  it('refuses a paper-global.yml that cannot be prepared before writing anything', async () => {
    const cause = new Error('/srv/mc/servers/alpha/data/config/paper-global.yml does not parse (bad); fix or remove it');
    const f = fakes({ configured: 'itzg/mc-router:1.57.2', prepareError: cause, status: 'exited' });
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProxyProtocolError);
    expect(error).toMatchObject({ code: 'paper_global_failed', server: 'alpha', cause });
    expect((error as Error).message).toBe(
      `Cannot enable PROXY protocol for 'alpha': ${cause.message}. Nothing was changed`
    );
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
    expect(f.deps.writePaperGlobal).not.toHaveBeenCalled();
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
  });

  it.each([
    [true, undefined],
    [false, true],
  ])('enabled %s: a paper-global.yml write failure rolls server.yaml back and says so', async (enabled, before) => {
    const cause = new Error('EACCES: permission denied');
    const doc = { ...base, routing: { ...base.routing, ...(before ? { proxyProtocol: true } : {}) } };
    const f = fakes({ doc, configured: 'itzg/mc-router:1.57.2', writeError: cause });
    const error = await setServerProxyProtocol(f.typed, 'alpha', enabled).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProxyProtocolError);
    expect(error).toMatchObject({ code: 'paper_global_failed', server: 'alpha', cause });
    expect((error as Error).message).toBe(
      '/srv/mc/servers/alpha/data/config/paper-global.yml could not be written (EACCES: permission denied), ' +
        `so servers/alpha/server.yaml was restored to routing.proxyProtocol: ${!enabled} and nothing was changed. ` +
        'Fix that and run the command again'
    );
    expect(f.deps.specRepo.write).toHaveBeenCalledTimes(2);
    expect(f.deps.specRepo.write.mock.calls[0]![0].routing.proxyProtocol).toBe(enabled ? true : undefined);
    expect(f.stored()!.routing.proxyProtocol).toBe(before);
  });

  it('a failed rollback keeps the manual-fix guidance', async () => {
    const cause = new Error('EACCES: permission denied');
    const f = fakes({ configured: 'itzg/mc-router:1.57.2', writeError: cause });
    f.deps.specRepo.write.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error('disk full'));
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'paper_global_failed', server: 'alpha', cause });
    expect((error as Error).message).toBe(
      "servers/alpha/server.yaml now has routing.proxyProtocol: true, but " +
        '/srv/mc/servers/alpha/data/config/paper-global.yml was not updated (EACCES: permission denied) ' +
        'and restoring server.yaml failed (disk full). ' +
        'Fix that and run the command again, or set proxies.proxy-protocol: true in that file by hand'
    );
    expect(f.deps.specRepo.write).toHaveBeenCalledTimes(2);
  });

  it('a write failure with server.yaml already on has nothing to roll back', async () => {
    const f = fakes({
      doc: { ...base, routing: { ...base.routing, proxyProtocol: true } },
      configured: 'itzg/mc-router:1.57.2',
      writeError: new Error('EACCES'),
    });
    const error = await setServerProxyProtocol(f.typed, 'alpha', true).catch((e: unknown) => e);
    expect((error as Error).message).toBe(
      "servers/alpha/server.yaml now has routing.proxyProtocol: true, but " +
        '/srv/mc/servers/alpha/data/config/paper-global.yml was not updated (EACCES). ' +
        'Fix that and run the command again, or set proxies.proxy-protocol: true in that file by hand'
    );
    expect(f.deps.specRepo.write).not.toHaveBeenCalled();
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
    expect(f.deps.writePaperGlobal).toHaveBeenCalledWith(expect.any(String), 'proxy-protocol: false\n');
    expect(result).toMatchObject({ enabled: false, changed: true });
  });
});

const ON = { 'mc-router.host': 'alpha.local', 'io.mcctl.server': 'alpha', 'mc-router.proxyProtocol': 'true' };
const OFF = { 'mc-router.host': 'alpha.local', 'io.mcctl.server': 'alpha' };
const ROUTER = 'itzg/mc-router:1.57.2';

describe('setServerProxyProtocol: the container after the files are written', () => {
  it.each<ContainerStatus>(['not_created', 'not_found'])('%s: the next start creates it, so nothing to do', async (status) => {
    const f = fakes({ configured: ROUTER, status });
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(result).toMatchObject({ recreated: false, recreateRequired: false });
    expect(result).not.toHaveProperty('recreateWarning');
    expect(f.deps.runtime.getStatusAsync).toHaveBeenCalledWith('alpha');
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
  });

  it.each([
    [true, ON],
    [false, OFF],
  ])('enabled %s with the container label already matching: not recreated, nothing required', async (enabled, labels) => {
    const f = fakes({ configured: ROUTER, status: 'exited', labels });
    const result = await setServerProxyProtocol(f.typed, 'alpha', enabled);
    expect(result).toMatchObject({ recreated: false, recreateRequired: false });
    expect(f.deps.router.getLabelsAsync).toHaveBeenCalledWith('alpha');
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
  });

  it.each<ContainerStatus>(['running', 'restarting', 'paused'])(
    '%s with a mismatching label: left alone, the user must recreate it',
    async (status) => {
      const f = fakes({ configured: ROUTER, status, labels: OFF });
      const result = await setServerProxyProtocol(f.typed, 'alpha', true);
      expect(result).toMatchObject({ recreated: false, recreateRequired: true });
      expect(result).not.toHaveProperty('recreateWarning');
      expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
    }
  );

  it.each<ContainerStatus>(['exited', 'created', 'dead'])(
    '%s with a mismatching label: recreated (without starting) after paper-global.yml',
    async (status) => {
      const f = fakes({ configured: ROUTER, status, labels: OFF });
      const result = await setServerProxyProtocol(f.typed, 'alpha', true);
      expect(result).toMatchObject({ recreated: true, recreateRequired: false });
      expect(result).not.toHaveProperty('recreateWarning');
      expect(f.deps.runtime.recreate).toHaveBeenCalledTimes(1);
      expect(f.deps.runtime.recreate).toHaveBeenCalledWith('alpha', { ifNotRunning: true });
      expect(f.deps.writePaperGlobal.mock.invocationCallOrder[0]).toBeLessThan(
        f.deps.runtime.recreate.mock.invocationCallOrder[0]!
      );
    }
  );

  it('a server that started in the meantime is left running and still needs a recreate', async () => {
    const f = fakes({ configured: ROUTER, status: 'exited', labels: OFF });
    f.deps.runtime.recreate.mockResolvedValueOnce({ success: true, skipped: 'running' });
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(result).toMatchObject({ recreated: false, recreateRequired: true });
  });

  it('treats empty labels as unknown, i.e. a mismatch, even when turning it off', async () => {
    const f = fakes({ status: 'exited', labels: {} });
    expect(await setServerProxyProtocol(f.typed, 'alpha', false)).toMatchObject({ recreated: true, recreateRequired: false });
    expect(f.deps.runtime.recreate).toHaveBeenCalledTimes(1);

    const running = fakes({ status: 'running', labels: {} });
    expect(await setServerProxyProtocol(running.typed, 'alpha', false)).toMatchObject({
      recreated: false,
      recreateRequired: true,
    });
    expect(running.deps.runtime.recreate).not.toHaveBeenCalled();
  });

  it('labels that cannot be read count as unknown too', async () => {
    const f = fakes({ status: 'exited' });
    f.deps.router.getLabelsAsync.mockRejectedValueOnce(new Error('inspect failed'));
    expect(await setServerProxyProtocol(f.typed, 'alpha', false)).toMatchObject({ recreated: true, recreateRequired: false });
  });

  const stoppedWarning = (reason: string) =>
    `The stopped container of 'alpha' could not be recreated (${reason}). mcctl start alpha will apply the change, ` +
    'but an auto-scale wake or docker start before that would start it with the old route';

  it('a failed recreate is a warning, not an error', async () => {
    const f = fakes({ configured: ROUTER, status: 'exited', labels: OFF });
    f.deps.runtime.recreate.mockResolvedValueOnce({ success: false, error: 'compose exploded' });
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(result).toMatchObject({ recreated: false, recreateRequired: true, recreateWarning: stoppedWarning('compose exploded') });
    expect(f.stored()!.routing.proxyProtocol).toBe(true);
  });

  it('a recreate that throws is a warning, not an error', async () => {
    const f = fakes({ configured: ROUTER, status: 'exited', labels: OFF });
    f.deps.runtime.recreate.mockRejectedValueOnce(new Error('docker timed out'));
    const result = await setServerProxyProtocol(f.typed, 'alpha', true);
    expect(result).toMatchObject({ recreated: false, recreateRequired: true, recreateWarning: stoppedWarning('docker timed out') });
  });

  it('a status query that throws is a warning, not an error, and nothing is recreated', async () => {
    const f = fakes({ status: 'exited', labels: ON });
    f.deps.runtime.getStatusAsync.mockRejectedValueOnce(new Error('Docker is not reachable'));
    const result = await setServerProxyProtocol(f.typed, 'alpha', false);
    expect(result).toMatchObject({
      recreated: false,
      recreateRequired: true,
      recreateWarning:
        "Could not check the container of 'alpha' (Docker is not reachable). If it is running, run " +
        'mcctl stop alpha && mcctl start alpha; if it is stopped, mcctl start alpha will apply the change, ' +
        'but an auto-scale wake or docker start before that would start it with the old route',
    });
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
  });

  it.each([
    ['type refusal', { doc: { ...base, type: 'FABRIC' }, configured: ROUTER }],
    ['router guard', { running: 'itzg/mc-router:1.47.1' }],
    ['paper-global.yml that cannot be prepared', { configured: ROUTER, prepareError: new Error('does not parse') }],
    ['paper-global.yml write failure', { configured: ROUTER, writeError: new Error('EACCES') }],
  ] as [string, FakeOpts][])('does not touch the container after a %s', async (_name, opts) => {
    const f = fakes({ ...opts, status: 'exited', labels: OFF });
    await expect(setServerProxyProtocol(f.typed, 'alpha', true)).rejects.toThrow();
    expect(f.deps.runtime.getStatusAsync).not.toHaveBeenCalled();
    expect(f.deps.runtime.recreate).not.toHaveBeenCalled();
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
      const deps = serverProxyProtocolDeps(
        paths,
        repo,
        { inspectRouterAsync: async () => null, getLabelsAsync: async () => ({}) },
        { getStatusAsync: async () => 'not_created', recreate: async () => ({ success: false, error: 'must not be called' }) }
      );

      const on = await setServerProxyProtocol(deps, 'alpha', true);
      expect(on).toMatchObject({ recreated: false, recreateRequired: false });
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
