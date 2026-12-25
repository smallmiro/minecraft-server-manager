import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { EnvValueError } from '@minecraft-docker/shared/utils';
import { ServerSpecError } from '@minecraft-docker/shared';
import { ServerConfigSchema } from '../src/schemas/config.js';
import { ConfigService } from '../src/services/ConfigService.js';

// Mock child_process module first
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  const EventEmitter = require('events');
  const { promisify } = require('util');

  const mockExec = Object.assign(
    vi.fn((cmd: any, opts: any, callback: any) => {
      process.nextTick(() => {
        callback(null, 'Command executed', '');
      });

      const mockProcess = new EventEmitter();
      (mockProcess as any).kill = vi.fn();
      return mockProcess;
    }),
    {
      [promisify.custom]: vi.fn((cmd: any, opts: any) => {
        return Promise.resolve({ stdout: 'Command executed', stderr: '' });
      }),
    }
  );

  return {
    ...actual,
    exec: mockExec,
  };
});

// Mock node:child_process for spawn
vi.mock('node:child_process', async (importOriginal) => {
  const EventEmitter = require('events');
  const actual = await importOriginal<typeof import('node:child_process')>();

  return {
    ...actual,
    spawn: vi.fn((command: string, args: string[]) => {
      const mockProcess = new EventEmitter();
      mockProcess.stdout = new EventEmitter();
      mockProcess.stderr = new EventEmitter();
      mockProcess.kill = vi.fn();

      setTimeout(() => {
        mockProcess.stdout.emit('data', Buffer.from('Server creation started\n'));
        mockProcess.emit('close', 0);
      }, 10);

      return mockProcess;
    }),
  };
});

// Mock audit-log-service
vi.mock('../src/services/audit-log-service.js', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

// PROXY protocol (#901): spec load and the shared use case are faked
const proxy = vi.hoisted(() => ({ load: vi.fn(), setServerProxyProtocol: vi.fn() }));
const fakeRuntime = { getStatusAsync: vi.fn(), recreate: vi.fn() };
const proxyDeps = { specRepo: { load: proxy.load }, runtime: fakeRuntime };

// Mock @minecraft-docker/shared module
vi.mock('@minecraft-docker/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@minecraft-docker/shared')>();
  return {
    ...actual,
    getAllServersAsync: vi.fn(),
    getServerInfoFromConfigAsync: vi.fn(),
    getServerDetailedInfo: vi.fn(),
    getContainerLogsAsync: vi.fn(),
    containerExistsAsync: vi.fn(),
    serverExistsAsync: vi.fn(),
    getContainerStatusAsync: vi.fn(),
    getContainerHealthAsync: vi.fn(),
    stopContainer: vi.fn(),
    setServerProxyProtocol: proxy.setServerProxyProtocol,
  };
});

// ServerSpec writes (#675) land on the mocked file writer, as the direct writes did
vi.mock('../src/lib/server-spec.js', async (importOriginal) => {
  const utils = await import('@minecraft-docker/shared/utils');
  const fs = await import('fs');
  const { join } = await import('path');
  return {
    ...(await importOriginal<typeof import('../src/lib/server-spec.js')>()),
    serverSpecRepositories: { create: () => ({ load: proxy.load }) },
    writeServerConfig: vi.fn(async (root: string, server: string, changes: { set?: Record<string, string>; remove?: string[] }) => {
      const file = join(root, 'servers', server, 'config.env');
      const content = fs.existsSync(file) ? String(fs.readFileSync(file, 'utf-8')) : '';
      utils.atomicWriteFileSync(file, utils.applyEnvChanges(content, changes, { raw: true }));
      return {};
    }),
  };
});

vi.mock('@minecraft-docker/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@minecraft-docker/shared/utils')>()),
  atomicWriteFileSync: vi.fn(),
}));

// World assignment use case (#670): PATCH level and world reset go through it
const worldUseCase = vi.hoisted(() => ({
  assignWorldByName: vi.fn(),
  planWorldReset: vi.fn(),
}));

// Mock fs module with path-aware logic
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    realpathSync: { native: (path: string) => path },
    existsSync: vi.fn(() => true),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    readdirSync: vi.fn(() => []),
    rmSync: vi.fn(),
  };
});

import {
  serverExistsAsync,
  getContainerStatusAsync,
  WorldAssignmentError,
  ProxyProtocolError,
} from '@minecraft-docker/shared';
import { writeAuditLog } from '../src/services/audit-log-service.js';
import { existsSync, readFileSync, readdirSync, rmSync } from 'fs';
import { atomicWriteFileSync } from '@minecraft-docker/shared/utils';

const mockedServerExists = vi.mocked(serverExistsAsync);
const mockedGetContainerStatus = vi.mocked(getContainerStatusAsync);
const mockExistsSync = vi.mocked(existsSync);
const mockReadFileSync = vi.mocked(readFileSync);
const mockWriteFileSync = vi.mocked(atomicWriteFileSync);
const mockReaddirSync = vi.mocked(readdirSync);
const mockRmSync = vi.mocked(rmSync);

describe('Server Config Routes', () => {
  let app: FastifyInstance;

  // Sample config.env content (comprehensive with new fields)
  const sampleConfigContent = `# Server Configuration
MOTD=A Minecraft Server
MAX_PLAYERS=20
DIFFICULTY=normal
GAMEMODE=survival
PVP=true
VIEW_DISTANCE=10
SPAWN_PROTECTION=16
MEMORY=4G
USE_AIKAR_FLAGS=true
LEVEL=world
LEVEL_TYPE=DEFAULT
ONLINE_MODE=TRUE
ENABLE_WHITELIST=FALSE
ENFORCE_WHITELIST=FALSE
ENFORCE_SECURE_PROFILE=FALSE
SIMULATION_DISTANCE=10
MAX_TICK_TIME=60000
ENABLE_AUTOPAUSE=false
ENABLE_RCON=true
RCON_PORT=25575
TZ=Asia/Seoul
UID=1000
GID=1000
`;

  beforeAll(async () => {
    app = await buildApp({ logger: false, container: { worldManagementUseCase: () => worldUseCase as never, containerRuntime: () => fakeRuntime as never, serverProxyProtocolDeps: () => proxyDeps as never } });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock implementations
    mockExistsSync.mockImplementation((path: string) => {
      // Default: all paths exist unless specified otherwise in test
      return true;
    });

    mockReadFileSync.mockImplementation((path: string) => {
      return sampleConfigContent;
    });

    mockWriteFileSync.mockImplementation(() => {});
    mockReaddirSync.mockReturnValue([]);
    mockRmSync.mockImplementation(() => {});
    worldUseCase.assignWorldByName.mockImplementation(async (worldName: string, serverName: string) => ({
      success: true,
      worldName,
      serverName,
    }));
    worldUseCase.planWorldReset.mockResolvedValue({ world: 'world' });
    proxy.load.mockResolvedValue(specOf('PAPER', true));
    proxy.setServerProxyProtocol.mockResolvedValue({ changed: true, enabled: true, recreated: false, recreateRequired: true });
  });

  const specOf = (type: string, proxyProtocol?: boolean) => ({
    document: { type, routing: { customHostnames: [], ...(proxyProtocol !== undefined && { proxyProtocol }) } },
  });

  describe('PROXY protocol (#901)', () => {
    beforeEach(() => {
      mockedServerExists.mockReturnValue(true as never);
    });
    const patch = (payload: unknown) =>
      app.inject({ method: 'PATCH', url: '/api/servers/testserver/config', payload: payload as object });

    it('GET returns the setting and support for PAPER and FABRIC', async () => {
      let res = await app.inject({ method: 'GET', url: '/api/servers/testserver/config' });
      expect(JSON.parse(res.body)).toMatchObject({ proxyProtocol: true, proxyProtocolSupported: true });
      proxy.load.mockResolvedValue(specOf('FABRIC'));
      res = await app.inject({ method: 'GET', url: '/api/servers/testserver/config' });
      expect(JSON.parse(res.body)).toMatchObject({ proxyProtocol: false, proxyProtocolSupported: false });
    });

    it('GET still works when the spec cannot be read', async () => {
      proxy.load.mockRejectedValue(new Error('boom'));
      const res = await app.inject({ method: 'GET', url: '/api/servers/testserver/config' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).proxyProtocol).toBeUndefined();
    });

    it('PATCH on calls the use case, requires a recreate and is audited', async () => {
      proxy.load.mockResolvedValue(specOf('PAPER'));
      const res = await patch({ proxyProtocol: true });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(proxy.setServerProxyProtocol).toHaveBeenCalledWith(proxyDeps, 'testserver', true);
      expect(body).toMatchObject({ recreateRequired: true, recreated: false, proxyProtocol: true });
      expect(body.changedFields).toContain('proxyProtocol');
      expect(body.message).toContain('mcctl stop testserver && mcctl start testserver');
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        status: 'success',
        details: expect.objectContaining({ changes: { proxyProtocol: { before: false, after: true } } }),
      }));
    });

    it('PATCH reports a stopped container recreated automatically', async () => {
      proxy.setServerProxyProtocol.mockResolvedValue({ changed: true, enabled: true, recreated: true, recreateRequired: false });
      const body = JSON.parse((await patch({ proxyProtocol: true })).body);
      expect(body).toMatchObject({ recreated: true, recreateRequired: false });
      expect(body.message).toBe('The stopped container was recreated with the new PROXY protocol setting; it applies on its next start.');
      expect(body.recreateWarning).toBeUndefined();
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        details: expect.objectContaining({ recreated: true, recreateRequired: false }),
      }));
    });

    it('PATCH uses the recreate warning as the message', async () => {
      proxy.setServerProxyProtocol.mockResolvedValue({
        changed: true, enabled: true, recreated: false, recreateRequired: true, recreateWarning: 'recreate failed: boom',
      });
      const body = JSON.parse((await patch({ proxyProtocol: true })).body);
      expect(body).toMatchObject({ recreated: false, recreateRequired: true, recreateWarning: 'recreate failed: boom', message: 'recreate failed: boom' });
    });

    it('PATCH with an already matching container needs nothing', async () => {
      proxy.setServerProxyProtocol.mockResolvedValue({ changed: false, enabled: true, recreated: false, recreateRequired: false });
      const body = JSON.parse((await patch({ proxyProtocol: true })).body);
      expect(body).toMatchObject({ recreated: false, recreateRequired: false });
      expect(body.message).toBeUndefined();
      expect(body.changedFields).not.toContain('proxyProtocol');
    });

    it('PATCH without proxyProtocol does not touch it', async () => {
      const res = await patch({ motd: 'x' });
      expect(proxy.setServerProxyProtocol).not.toHaveBeenCalled();
      expect(JSON.parse(res.body)).toMatchObject({ recreateRequired: false, recreated: false });
      expect(JSON.parse(res.body).message).toBeUndefined();
    });

    it('PATCH on for FABRIC is 400 with the type message', async () => {
      proxy.load.mockResolvedValue(specOf('FABRIC'));
      const res = await patch({ proxyProtocol: true, motd: 'x' });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).message).toContain('FABRIC');
      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });

    it('a refused level leaves PROXY untouched (400, nothing applied)', async () => {
      const res = await patch({ proxyProtocol: true, level: 'bad name!' });
      expect(res.statusCode).toBe(400);
      expect(proxy.setServerProxyProtocol).not.toHaveBeenCalled();
    });

    it('a refused env value leaves PROXY untouched (400, nothing applied)', async () => {
      const res = await patch({ proxyProtocol: true, motd: 'a\nb' });
      expect(res.statusCode).toBe(400);
      expect(proxy.setServerProxyProtocol).not.toHaveBeenCalled();
    });

    it('an unsupported type with a level is 400 before anything is applied', async () => {
      proxy.load.mockResolvedValue(specOf('FABRIC'));
      const res = await patch({ proxyProtocol: true, level: 'other' });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).message).toContain('FABRIC');
      expect(proxy.setServerProxyProtocol).not.toHaveBeenCalled();
      expect(worldUseCase.assignWorldByName).not.toHaveBeenCalled();
    });

    it('a world refusal after a PROXY change is audited and reports the proxy result', async () => {
      worldUseCase.assignWorldByName.mockResolvedValue({ success: false, errorCode: 'server_running', error: 'Server is running' });
      const res = await patch({ proxyProtocol: true, level: 'other' });
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).message).toContain('Server is running');
      expect(JSON.parse(res.body).message).toContain('PROXY protocol was already changed');
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        status: 'failure',
        details: expect.objectContaining({
          changes: { proxyProtocol: { before: true, after: true } },
          recreateRequired: true,
          recreated: false,
        }),
      }));
    });

    it('router too old is 409 and paper_global_failed is 500', async () => {
      proxy.setServerProxyProtocol.mockRejectedValue(new ProxyProtocolError('router_too_old', 'run mcctl upgrade first', 'testserver'));
      let res = await patch({ proxyProtocol: true });
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).message).toBe('run mcctl upgrade first');
      proxy.setServerProxyProtocol.mockRejectedValue(new ProxyProtocolError('paper_global_failed', 'cannot write paper-global.yml', 'testserver'));
      res = await patch({ proxyProtocol: true });
      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body).message).toBe('cannot write paper-global.yml');
    });

    it('rejects a non-boolean proxyProtocol', async () => {
      const res = await patch({ proxyProtocol: 'yes' });
      expect(res.statusCode).toBe(400);
      expect(proxy.setServerProxyProtocol).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/servers/:name/config', () => {
    it('should return 404 if server does not exist', async () => {
      mockedServerExists.mockReturnValue(false);

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/nonexistent/config',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
      expect(body.message).toContain("Server 'nonexistent' not found");
    });

    it('should return 404 if config.env does not exist', async () => {
      mockedServerExists.mockReturnValue(true);

      // Make existsSync return false for config.env path
      mockExistsSync.mockImplementation((path: string) => {
        const pathStr = String(path);
        if (pathStr.includes('config.env')) {
          return false;
        }
        return true;
      });

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
      expect(body.message).toContain("Configuration for server 'testserver' not found");
    });

    it('should return 200 with parsed config when config.env exists', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.config).toBeDefined();
      expect(body.config.motd).toBe('A Minecraft Server');
      expect(body.config.maxPlayers).toBe(20);
      expect(body.config.difficulty).toBe('normal');
      expect(body.config.gameMode).toBe('survival');
      expect(body.config.pvp).toBe(true);
      expect(body.config.viewDistance).toBe(10);
      expect(body.config.spawnProtection).toBe(16);
      expect(body.config.memory).toBe('4G');
      expect(body.config.useAikarFlags).toBe(true);
      // New fields from #365
      expect(body.config.levelType).toBe('default');
      expect(body.config.onlineMode).toBe(true);
      expect(body.config.enableWhitelist).toBe(false);
      expect(body.config.enforceWhitelist).toBe(false);
      expect(body.config.enforceSecureProfile).toBe(false);
      expect(body.config.simulationDistance).toBe(10);
      expect(body.config.maxTickTime).toBe(60000);
      expect(body.config.enableAutopause).toBe(false);
      expect(body.config.enableRcon).toBe(true);
      expect(body.config.rconPort).toBe(25575);
      expect(body.config.tz).toBe('Asia/Seoul');
      expect(body.config.uid).toBe(1000);
      expect(body.config.gid).toBe(1000);
    });

    it('should return 500 on internal error', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockImplementation(() => {
        throw new Error('File system error');
      });

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config',
      });

      expect(response.statusCode).toBe(500);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('InternalServerError');
      expect(body.message).toBe('Failed to get server configuration');
    });
  });

  describe('PATCH /api/servers/:name/config', () => {
    it('should return 404 if server does not exist', async () => {
      mockedServerExists.mockReturnValue(false);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/nonexistent/config',
        payload: {
          motd: 'New MOTD',
        },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
      expect(body.message).toContain("Server 'nonexistent' not found");
    });

    it('should return 200 with updated config and changedFields', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      let writtenContent = '';
      mockWriteFileSync.mockImplementation((path: any, content: any) => {
        writtenContent = String(content);
      });

      // After write, readFileSync should return updated content
      mockReadFileSync.mockImplementation((path: string) => {
        if (writtenContent) {
          return writtenContent;
        }
        return sampleConfigContent;
      });

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          motd: 'Updated MOTD',
          maxPlayers: 50,
          difficulty: 'hard',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toContain('motd');
      expect(body.changedFields).toContain('maxPlayers');
      expect(body.changedFields).toContain('difficulty');
      expect(body.restartRequired).toBe(false);
      expect(mockWriteFileSync).toHaveBeenCalled();
    });

    it('should set restartRequired=true when memory is changed', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          memory: '8G',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toContain('memory');
      expect(body.restartRequired).toBe(true);
    });

    it('should set restartRequired=true when useAikarFlags is changed', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          useAikarFlags: false,
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toContain('useAikarFlags');
      expect(body.restartRequired).toBe(true);
    });

    it('should set restartRequired=true when security fields are changed', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          onlineMode: false,
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toContain('onlineMode');
      expect(body.restartRequired).toBe(true);
    });

    it('should update world and auto-pause fields', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      let writtenContent = '';
      mockWriteFileSync.mockImplementation((path: any, content: any) => {
        writtenContent = String(content);
      });
      mockReadFileSync.mockImplementation(() => {
        return writtenContent || sampleConfigContent;
      });

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          enableAutopause: true,
          simulationDistance: 16,
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toContain('enableAutopause');
      expect(body.changedFields).toContain('simulationDistance');
      expect(body.restartRequired).toBe(true); // enableAutopause requires restart
    });

    it('should reject invalid memory format', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          memory: 'invalid',
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should accept valid memory format (digits + M or G)', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          memory: '8G',
        },
      });

      expect(response.statusCode).toBe(200);
    });

    it('should reject motd exceeding 500 characters', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          motd: 'x'.repeat(501),
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should accept motd within 500 characters', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      let writtenContent = '';
      mockWriteFileSync.mockImplementation((path: any, content: any) => {
        writtenContent = String(content);
      });
      mockReadFileSync.mockImplementation(() => {
        return writtenContent || sampleConfigContent;
      });

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          motd: 'x'.repeat(500),
        },
      });

      expect(response.statusCode).toBe(200);
    });

    it('should handle no actual changes (empty changedFields)', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: {
          motd: 'A Minecraft Server', // Same as existing
          maxPlayers: 20, // Same as existing
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.changedFields).toHaveLength(0);
      expect(body.restartRequired).toBe(false);
      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });

    describe('level (LEVEL) validation (#649)', () => {
      it.each(['../escape', 'my world', 'world.old'])(
        'rejects a new level %s that is not a valid world name',
        async (level) => {
          mockedServerExists.mockReturnValue(true);

          const response = await app.inject({
            method: 'PATCH',
            url: '/api/servers/testserver/config',
            payload: { level },
          });

          expect(response.statusCode).toBe(400);
          expect(mockWriteFileSync).not.toHaveBeenCalled();
        }
      );

      it('assigns a valid new level through the world use case (#670)', async () => {
        mockedServerExists.mockReturnValue(true);

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { level: 'new_world-2', motd: 'Updated MOTD' },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body);
        expect(body.changedFields).toEqual(expect.arrayContaining(['level', 'motd']));
        expect(body.restartRequired).toBe(true);
        expect(worldUseCase.assignWorldByName).toHaveBeenCalledWith('new_world-2', 'testserver', {
          requireExisting: false,
        });
        // LEVEL is written by the assignment port, not by the config update
        expect(String(mockWriteFileSync.mock.calls[0]?.[1])).not.toMatch(/^LEVEL=new_world-2$/m);
      });

      it('cannot smuggle a LEVEL line through another field (#670, #726)', async () => {
        mockedServerExists.mockReturnValue(true);

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { motd: 'x\nLEVEL=held' },
        });

        expect(response.statusCode).toBe(400);
        expect(worldUseCase.assignWorldByName).not.toHaveBeenCalled();
        expect(mockWriteFileSync).not.toHaveBeenCalled();
      });

      it.each([
        ['conflict', 409],
        ['server_running', 409],
        ['undetermined', 409],
        ['internal_world', 409],
      ])('refuses a new level with %s -> %i and writes nothing (#670)', async (errorCode, status) => {
        mockedServerExists.mockReturnValue(true);
        worldUseCase.assignWorldByName.mockResolvedValueOnce({
          success: false,
          worldName: 'taken',
          serverName: 'testserver',
          error: 'refused',
          errorCode,
        });

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { level: 'taken', motd: 'Updated MOTD' },
        });

        expect(response.statusCode).toBe(status);
        expect(JSON.parse(response.body).message).toBe('refused');
        expect(mockWriteFileSync).not.toHaveBeenCalled();
      });

      it.each([
        ['edit_conflict', 409],
        ['locked', 409],
        ['invalid_spec', 400],
      ])('answers a ServerSpec refusal %s of the level write with %i (#675)', async (specErrorCode, status) => {
        mockedServerExists.mockReturnValue(true);
        worldUseCase.assignWorldByName.mockResolvedValueOnce({
          success: false,
          worldName: 'new_world',
          serverName: 'testserver',
          error: 'spec refused',
          specErrorCode,
        });

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { level: 'new_world' },
        });

        expect(response.statusCode).toBe(status);
        expect(JSON.parse(response.body).message).toBe('spec refused');
      });

      it('keeps saving when an existing legacy level is sent back unchanged', async () => {
        mockedServerExists.mockReturnValue(true);
        mockReadFileSync.mockReturnValue(sampleConfigContent.replace('LEVEL=world', 'LEVEL=My World'));

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { level: 'My World', motd: 'Updated MOTD' },
        });

        expect(response.statusCode).toBe(200);
        expect(worldUseCase.assignWorldByName).not.toHaveBeenCalled();
      });
    });

    // config.env is the container's env_file: a line break in any text value
    // would add a setting such as MODS=<url> (#726)
    describe('single-line values (#726)', () => {
      const STRING_FIELDS = Object.entries(ServerConfigSchema.properties)
        .filter(([, schema]) => (schema as { type?: string }).type === 'string')
        .map(([field]) => field);

      it('covers every free-text field', () => {
        expect(STRING_FIELDS).toEqual(expect.arrayContaining([
          'motd', 'level', 'seed', 'icon', 'initMemory', 'maxMemory', 'jvmXxOpts', 'tz',
          'resourcePack', 'resourcePackSha1', 'resourcePackPrompt', 'rconPassword',
          'websocketAddress', 'websocketPassword', 'websocketAllowedOrigins',
          'paperConfigRepo', 'pufferfishConfigRepo', 'purpurConfigRepo', 'serverPropertiesRepoUrl',
        ]));
      });

      it.each(STRING_FIELDS.flatMap((field) => [
        [field, 'x\nMODS=http://evil/x.jar'],
        [field, 'x\rMODS=http://evil/x.jar'],
        [field, 'x\u0000y'],
        [field, 'x\u001by'],
        [field, 'x\u2028MODS=x'],
        [field, '"" MODS=http://evil/x.jar'],
      ]))('rejects %s=%j with 400 without writing config.env', async (field, value) => {
        mockedServerExists.mockReturnValue(true);

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { [field]: value },
        });

        expect(response.statusCode).toBe(400);
        expect(mockWriteFileSync).not.toHaveBeenCalled();
      });

      it.each([
        { motd: '§6Welcome §lto my server§r - have fun!' },
        { motd: 'A Minecraft Server, v2 (beta) & friends' },
        { motd: 'The "best" server' },
        { seed: '-9223372036854775808' },
        { seed: 'a text seed with spaces' },
        { icon: 'https://example.com/icon.png' },
        { resourcePack: 'https://example.com/pack.zip?v=1&dl=true' },
        { resourcePackPrompt: 'Please accept the pack!' },
        { jvmXxOpts: '-XX:+UseG1GC -XX:MaxGCPauseMillis=200' },
        { tz: 'Europe/Berlin' },
        { rconPassword: 'p@ss w0rd!$#' },
        { websocketAllowedOrigins: 'http://a.example,https://b.example' },
      ])('accepts %j', async (payload) => {
        mockedServerExists.mockReturnValue(true);

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload,
        });

        expect(response.statusCode).toBe(200);
        expect(mockWriteFileSync).toHaveBeenCalled();
      });

      it('returns 400 when the config.env writer rejects a value', async () => {
        mockedServerExists.mockReturnValue(true);
        const spy = vi.spyOn(ConfigService.prototype, 'updateConfig').mockImplementationOnce(() => {
          throw new EnvValueError('MOTD');
        });

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { motd: 'Updated MOTD' },
        });

        spy.mockRestore();
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: 'BadRequest' });
      });

      it.each([
        ['invalid_spec', 400],
        ['locked', 409],
        ['undetermined', 409],
      ] as const)('maps a refused ServerSpec write (%s) to %i (#675)', async (code, status) => {
        mockedServerExists.mockReturnValue(true);
        const spy = vi
          .spyOn(ConfigService.prototype, 'updateConfig')
          .mockRejectedValueOnce(new ServerSpecError(code, `spec ${code}`, 'testserver'));

        const response = await app.inject({
          method: 'PATCH',
          url: '/api/servers/testserver/config',
          payload: { motd: 'Updated MOTD' },
        });

        spy.mockRestore();
        expect(response.statusCode).toBe(status);
        expect(response.json().message).toContain(`spec ${code}`);
      });
    });
  });

  describe('POST /api/servers/:name/world/reset', () => {
    it('wipes the world the assignment port resolved, not a re-parsed LEVEL (#670)', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      // ConfigService would keep the quotes of LEVEL='My World'
      mockReadFileSync.mockReturnValue(sampleConfigContent.replace('LEVEL=world', "LEVEL='My World'"));
      worldUseCase.planWorldReset.mockResolvedValueOnce({ world: 'My World' });

      const response = await app.inject({ method: 'POST', url: '/api/servers/testserver/world/reset' });

      expect(response.statusCode).toBe(200);
      expect(String(mockReaddirSync.mock.calls[0]?.[0])).toMatch(/[/\\]worlds[/\\]My World$/);
    });

    it.each([
      ['internal_world', 409],
      ['conflict', 409],
      ['undetermined', 409],
    ])('refuses when the assignment check says %s -> %i (#670)', async (code, status) => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      worldUseCase.planWorldReset.mockResolvedValueOnce(new WorldAssignmentError(code, 'not this world'));

      const response = await app.inject({ method: 'POST', url: '/api/servers/testserver/world/reset' });

      expect(response.statusCode).toBe(status);
      expect(JSON.parse(response.body).message).toBe('not this world');
      expect(mockRmSync).not.toHaveBeenCalled();
      expect(worldUseCase.planWorldReset).toHaveBeenCalledWith('testserver');
    });

    it('should return 404 if server does not exist', async () => {
      mockedServerExists.mockReturnValue(false);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/nonexistent/world/reset',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
      expect(body.message).toContain("Server 'nonexistent' not found");
    });

    it('should return 409 if server is running', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('running');

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('Conflict');
      expect(body.message).toContain('Server must be stopped before resetting world');
      expect(body.message).toContain('running');
    });

    it('should return 409 if server is in created state', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('created');

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('Conflict');
      expect(body.message).toContain('Server must be stopped before resetting world');
    });

    it('should return 404 if world does not exist', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockImplementation((path: string) => {
        const pathStr = String(path);
        // Config exists but world doesn't
        if (pathStr.includes('worlds/world')) {
          return false;
        }
        return true;
      });
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
      expect(body.message).toContain("World 'world' not found");
    });

    it('should return 400 for path traversal attempt', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockReturnValue(true);

      // Defense in depth: the real assignment port reports such a LEVEL as
      // undetermined (409); the route still refuses a path that leaves worlds/
      worldUseCase.planWorldReset.mockResolvedValueOnce({ world: '../../etc' });

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('BadRequest');
      expect(body.message).toContain('Invalid world name in server configuration');
    });

    it('should return 200 and reset world when server is stopped', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      // Mock world directory contents
      mockReaddirSync.mockReturnValue([
        { name: 'level.dat', isDirectory: () => false },
        { name: 'region', isDirectory: () => true },
        { name: 'data', isDirectory: () => true },
        { name: '.meta', isDirectory: () => false },
      ] as any);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);

      expect(body.success).toBe(true);
      expect(body.message).toContain('World data has been reset');
      expect(body.worldName).toBe('world');

      // Verify rmSync was called for each entry except .meta
      expect(mockRmSync).toHaveBeenCalledTimes(3);
      expect(mockRmSync).not.toHaveBeenCalledWith(
        expect.stringContaining('.meta'),
        expect.anything()
      );
    });

    it('should preserve .meta file during world reset', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      // Mock world directory with .meta file
      mockReaddirSync.mockReturnValue([
        { name: 'level.dat', isDirectory: () => false },
        { name: '.meta', isDirectory: () => false },
        { name: 'region', isDirectory: () => true },
      ] as any);

      await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      // Verify rmSync was called exactly twice (not for .meta)
      expect(mockRmSync).toHaveBeenCalledTimes(2);

      // Verify .meta was NOT deleted
      const rmSyncCalls = mockRmSync.mock.calls;
      const metaDeleted = rmSyncCalls.some(([path]) => String(path).endsWith('.meta'));
      expect(metaDeleted).toBe(false);
    });

    it('should accept exited status as valid for reset', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);
      mockReaddirSync.mockReturnValue([
        { name: 'level.dat', isDirectory: () => false },
      ] as any);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(true);
    });

    it('should accept not_found status as valid for reset', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('not_found');
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);
      mockReaddirSync.mockReturnValue([
        { name: 'level.dat', isDirectory: () => false },
      ] as any);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(true);
    });
  });

  describe('Response Format', () => {
    it('should return JSON content type for GET config', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config',
      });

      expect(response.headers['content-type']).toContain('application/json');
    });

    it('should return JSON content type for PATCH config', async () => {
      mockedServerExists.mockReturnValue(true);
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/servers/testserver/config',
        payload: { motd: 'Test' },
      });

      expect(response.headers['content-type']).toContain('application/json');
    });

    it('should return JSON content type for POST world reset', async () => {
      mockedServerExists.mockReturnValue(true);
      mockedGetContainerStatus.mockReturnValue('exited');
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue(sampleConfigContent);
      mockReaddirSync.mockReturnValue([]);

      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/world/reset',
      });

      expect(response.headers['content-type']).toContain('application/json');
    });
  });
});
