import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ServerSpecError, serverExistsAsync, type IServerSpecRepository, type ServerSpecDocument } from '@minecraft-docker/shared';
import { buildApp } from '../src/app.js';
import { writeAuditLog } from '../src/services/audit-log-service.js';

vi.mock('@minecraft-docker/shared', async original => ({
  ...await original<typeof import('@minecraft-docker/shared')>(),
  serverExistsAsync: vi.fn().mockResolvedValue(false),
}));
vi.mock('../src/services/audit-log-service.js', async original => ({
  ...await original<typeof import('../src/services/audit-log-service.js')>(),
  writeAuditLog: vi.fn(),
}));

describe('Kubernetes server settings', () => {
  let app: FastifyInstance;
  let doc: ServerSpecDocument;
  const load = vi.fn<IServerSpecRepository['load']>();
  const write = vi.fn<IServerSpecRepository['write']>();
  const recreate = vi.fn();
  const container = {
    runtimeKind: 'kubernetes' as const,
    gameDomain: 'play.example.org',
    serverSpecs: { load, write, list: vi.fn(), save: vi.fn(), delete: vi.fn() },
    containerRuntime: () => ({ recreate }) as never,
  };
  beforeAll(async () => {
    app = await buildApp({ logger: false, container });
    await app.ready();
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => {
    vi.clearAllMocks();
    doc = {
      name: 'survival', type: 'PAPER', specVersion: 1, image: 'itzg/minecraft-server', memory: '3G',
      env: { MODE: 'creative', MAX_PLAYERS: '7', PVP: 'false', MOTD: 'original', RCON_PASSWORD: 'sensitive', WEBSOCKET_PASSWORD: 'sensitive' },
      routing: { customHostnames: ['game.example.org'], autoScale: { up: true, down: true } },
      world: { level: 'myworld', storage: 'data' },
    };
    load.mockImplementation(async () => ({ document: doc, revision: 'v1', warnings: [] }));
    write.mockResolvedValue(undefined);
  });

  const url = '/api/servers/survival';
  const patch = (payload: object) => app.inject({ method: 'PATCH', url: url + '/config', payload });
  const put = (customHostnames: string[]) =>
    app.inject({ method: 'PUT', url: url + '/hostnames', payload: { customHostnames } });

  it('reads only safe settings, without host discovery', async () => {
    const result = await app.inject({ url: url + '/config' });
    expect(result.statusCode).toBe(200);
    expect(result.json().config).toEqual({
      memory: '3G', level: 'myworld', gameMode: 'creative', maxPlayers: 7, pvp: false, motd: 'original',
    });
    expect(result.body).not.toContain('sensitive');
    expect(serverExistsAsync).not.toHaveBeenCalled();
  });

  it('saves with the loaded revision, preserves routing and data, never restarts a player', async () => {
    const result = await patch({ level: 'myworld', motd: 'next', memory: '4G', pvp: true, maxPlayers: 8 });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      success: true, restartRequired: true, recreateRequired: false, recreated: false,
      config: { memory: '4G', pvp: true, motd: 'next', maxPlayers: 8 },
    });
    expect(result.json().changedFields.sort()).toEqual(['maxPlayers', 'memory', 'motd', 'pvp']);
    expect(write).toHaveBeenCalledWith({
      ...doc, memory: '4G', env: { ...doc.env, MOTD: 'next', PVP: 'true', MAX_PLAYERS: '8' },
    }, { expectedRevision: 'v1' });
    expect(doc.env.MOTD).toBe('original');
    expect(recreate).not.toHaveBeenCalled();
    expect(serverExistsAsync).not.toHaveBeenCalled();
    expect(result.body).not.toContain('sensitive');
    expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain('sensitive');
  });

  it.each([
    { jvmXxOpts: 'sensitive' }, { rconPassword: 'sensitive' }, { enableSsh: true },
    { uid: 0 }, { proxyProtocol: true }, { enableRcon: false }, { memory: '0M' }, { maxPlayers: 2.5 },
    { arbitraryKey: 'sensitive' },
  ])('rejects unsafe or unsupported changes atomically (%#)', async setting => {
    const res = await patch({ motd: 'not applied', ...setting });
    expect(res.statusCode).toBe(400);
    expect(write).not.toHaveBeenCalled();
    expect(res.body).not.toContain('sensitive');
    expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain('sensitive');
  });

  it('refuses world reassignment, ambiguous storage and destructive reset', async () => {
    expect((await patch({ level: 'other' })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: url + '/world/reset' })).statusCode).toBe(409);
    doc.world.storage = 'universe';
    expect((await patch({ motd: 'next' })).statusCode).toBe(409);
    expect((await put(['new.example.org'])).statusCode).toBe(409);
    expect(write).not.toHaveBeenCalled();
    expect(serverExistsAsync).not.toHaveBeenCalled();
  });

  it('combines the configured server domain with custom names and applies Service routing without recreation', async () => {
    const get = await app.inject({ url: url + '/hostnames' });
    expect(get.statusCode).toBe(200);
    expect(get.json().hostnames).toEqual(['survival.play.example.org', 'game.example.org']);
    const res = await put(['NEW.example.org']);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      success: true, recreateRequired: false, hostnames: ['survival.play.example.org', 'new.example.org'],
      systemHostnames: [{ hostname: 'survival.play.example.org', type: 'system' }],
      customHostnames: ['new.example.org'], playitDomain: null,
    });
    expect(write).toHaveBeenCalledWith({
      ...doc, routing: { ...doc.routing, customHostnames: ['new.example.org'] },
    }, { expectedRevision: 'v1' });
    expect((await app.inject({ method: 'POST', url: url + '/hostnames/apply' })).statusCode).toBe(200);
    expect(recreate).not.toHaveBeenCalled();
    expect(serverExistsAsync).not.toHaveBeenCalled();
  });

  it('rejects reserved, duplicate and invalid hostnames', async () => {
    for (const names of [['survival.play.example.org'], ['a.com', 'A.COM'], ['a..com']]) {
      expect((await put(names)).statusCode).toBe(400);
    }
    expect(write).not.toHaveBeenCalled();
  });

  it('distinguishes absence from revision conflicts and API failure without exposing errors', async () => {
    load.mockResolvedValueOnce(null);
    expect((await put([])).statusCode).toBe(404);
    write.mockRejectedValueOnce(new ServerSpecError('conflict', 'sensitive'));
    const conflict = await patch({ difficulty: 'hard' });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).not.toContain('sensitive');
    load.mockRejectedValueOnce(new Error('sensitive'));
    const unavailable = await app.inject({ url: url + '/hostnames' });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.body).not.toContain('sensitive');
    expect(serverExistsAsync).not.toHaveBeenCalled();
  });
});
