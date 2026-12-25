/**
 * Config Snapshot API Route Tests
 * Tests CRUD operations for /api/servers/:name/config-snapshots endpoints
 * and /api/config-snapshots/:id1/diff/:id2 endpoint
 *
 * Uses mock snapshot storage and a configured server in an empty Docker runtime.
 */
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

const TEST_PLATFORM_PATH = join(import.meta.dirname, '.tmp-config-snapshot-test');
const TEST_DATA_DIR = join(TEST_PLATFORM_PATH, 'data');
const TEST_SERVERS_DIR = join(TEST_PLATFORM_PATH, 'servers');

// Set env vars BEFORE any imports
process.env.MCCTL_ROOT = TEST_PLATFORM_PATH;
process.env.AUTH_MODE = 'disabled';
process.env.NODE_ENV = 'test';

// Mock audit-log-service
vi.mock('../src/services/audit-log-service.js', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
  getAuditLogRepository: vi.fn(),
}));

// In-memory config snapshot state
const snapshotStore = new Map<string, {
  id: string;
  serverName: string;
  createdAt: string;
  description: string;
  files: Array<{ path: string; hash: string; size: number }>;
  scheduleId?: string;
}>();

let snapshotIdCounter = 0;

function createMockSnapshot(serverName: string, description?: string) {
  snapshotIdCounter++;
  const id = `snapshot-${snapshotIdCounter}`;
  const snapshot = {
    id,
    serverName,
    createdAt: new Date().toISOString(),
    description: description ?? '',
    files: [
      { path: 'server.properties', hash: `hash-${snapshotIdCounter}-a`, size: 1024 },
      { path: 'config.env', hash: `hash-${snapshotIdCounter}-b`, size: 512 },
    ],
  };
  snapshotStore.set(id, snapshot);
  return snapshot;
}

// Keep the real server existence check while mocking snapshot storage.
vi.mock('../src/services/config-snapshot-service.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/services/config-snapshot-service.js')>(),
  getConfigSnapshotUseCase: vi.fn(() => ({})),
  checkServerExists: vi.fn((await importOriginal<typeof import('../src/services/config-snapshot-service.js')>()).checkServerExists),
  createSnapshot: vi.fn().mockImplementation(async (serverName: string, description?: string) => {
    const s = createMockSnapshot(serverName, description);
    return {
      toJSON: () => s,
      id: s.id,
      serverName: { value: s.serverName },
      files: s.files.map((f: { path: string; hash: string; size: number }) => ({
        path: f.path,
        hash: f.hash,
        size: f.size,
        toJSON: () => f,
      })),
    };
  }),

  listSnapshots: vi.fn().mockImplementation(async (serverName: string, _limit?: number, _offset?: number) => {
    const snapshots = Array.from(snapshotStore.values())
      .filter((s) => s.serverName === serverName);
    return {
      snapshots: snapshots.map((s) => ({
        toJSON: () => s,
        id: s.id,
        serverName: { value: s.serverName },
      })),
      total: snapshots.length,
    };
  }),

  getSnapshotById: vi.fn().mockImplementation(async (id: string) => {
    const s = snapshotStore.get(id);
    if (!s) return null;
    return {
      toJSON: () => s,
      id: s.id,
      serverName: { value: s.serverName },
      files: s.files.map((f: { path: string; hash: string; size: number }) => ({
        path: f.path,
        hash: f.hash,
        size: f.size,
        toJSON: () => f,
      })),
    };
  }),

  deleteSnapshot: vi.fn().mockImplementation(async (id: string) => {
    snapshotStore.delete(id);
  }),

  diffSnapshots: vi.fn().mockImplementation(async (id1: string, id2: string) => {
    return {
      toJSON: () => ({
        baseSnapshotId: id1,
        compareSnapshotId: id2,
        changes: [
          {
            path: 'server.properties',
            status: 'modified',
            oldContent: 'old-content',
            newContent: 'new-content',
            oldHash: 'old-hash',
            newHash: 'new-hash',
          },
        ],
        summary: { added: 0, modified: 1, deleted: 0 },
        hasChanges: true,
      }),
    };
  }),

  restoreSnapshot: vi.fn().mockResolvedValue(undefined),

  isServerRunning: vi.fn().mockImplementation(async (serverName: string) => {
    return serverName === 'running-server';
  }),

  closeConfigSnapshotDatabase: vi.fn(),
}));

describe('Config Snapshot Routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    mkdirSync(TEST_DATA_DIR, { recursive: true });
    const serverDir = join(TEST_SERVERS_DIR, 'testserver');
    mkdirSync(serverDir, { recursive: true });
    writeFileSync(join(serverDir, 'config.env'), 'TYPE=PAPER\n');
    const { buildApp } = await import('../src/app.js');
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    try {
      rmSync(TEST_PLATFORM_PATH, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  beforeEach(() => {
    snapshotStore.clear();
    snapshotIdCounter = 0;
    vi.clearAllMocks();
  });

  // ==========================================================
  // POST /api/servers/:name/config-snapshots
  // ==========================================================
  describe('POST /api/servers/:name/config-snapshots', () => {
    it('should create a snapshot for a configured server without a container and return 201', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/config-snapshots',
        payload: { description: 'Test snapshot' },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('id');
      expect(body.serverName).toBe('testserver');
      expect(body.description).toBe('Test snapshot');
      expect(body.files).toHaveLength(2);
    });

    it('should create a snapshot without description', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/config-snapshots',
        payload: {},
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.description).toBe('');
    });

    it('should return 404 for non-existent server', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/nonexistent/config-snapshots',
        payload: {},
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
    });
  });

  // ==========================================================
  // GET /api/servers/:name/config-snapshots
  // ==========================================================
  describe('GET /api/servers/:name/config-snapshots', () => {
    it('should list snapshots for a server', async () => {
      // Create some snapshots first
      createMockSnapshot('testserver', 'Snapshot 1');
      createMockSnapshot('testserver', 'Snapshot 2');
      createMockSnapshot('otherserver', 'Other');

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config-snapshots',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('snapshots');
      expect(body).toHaveProperty('total');
      expect(body.total).toBe(2);
    });

    it('should return empty list for server with no snapshots', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config-snapshots',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.snapshots).toHaveLength(0);
      expect(body.total).toBe(0);
    });

    it('should return 404 for non-existent server', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/nonexistent/config-snapshots',
      });

      expect(response.statusCode).toBe(404);
    });

    it('should support limit and offset query params', async () => {
      createMockSnapshot('testserver', 'Snapshot 1');
      createMockSnapshot('testserver', 'Snapshot 2');

      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config-snapshots?limit=1&offset=0',
      });

      expect(response.statusCode).toBe(200);
    });
  });

  // ==========================================================
  // GET /api/servers/:name/config-snapshots/:id
  // ==========================================================
  describe('GET /api/servers/:name/config-snapshots/:id', () => {
    it('should get snapshot details', async () => {
      const snapshot = createMockSnapshot('testserver', 'My snapshot');

      const response = await app.inject({
        method: 'GET',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}`,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.id).toBe(snapshot.id);
      expect(body.description).toBe('My snapshot');
      expect(body.files).toHaveLength(2);
    });

    it('should return 404 for non-existent snapshot', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/servers/testserver/config-snapshots/nonexistent-id',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error).toBe('NotFound');
    });

    it('should return 404 if snapshot belongs to different server', async () => {
      const snapshot = createMockSnapshot('myserver', 'Other server snapshot');

      const response = await app.inject({
        method: 'GET',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}`,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  // ==========================================================
  // DELETE /api/servers/:name/config-snapshots/:id
  // ==========================================================
  describe('DELETE /api/servers/:name/config-snapshots/:id', () => {
    it('should delete a snapshot and return 204', async () => {
      const snapshot = createMockSnapshot('testserver', 'To be deleted');

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}`,
      });

      expect(response.statusCode).toBe(204);
    });

    it('should return 404 for non-existent snapshot', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/servers/testserver/config-snapshots/nonexistent-id',
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 404 if snapshot belongs to different server', async () => {
      const snapshot = createMockSnapshot('myserver', 'Other server');

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}`,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  // ==========================================================
  // POST /api/servers/:name/config-snapshots/:id/restore
  // ==========================================================
  describe('POST /api/servers/:name/config-snapshots/:id/restore', () => {
    it('should restore a snapshot', async () => {
      const snapshot = createMockSnapshot('testserver', 'To restore');

      const response = await app.inject({
        method: 'POST',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`,
        payload: { createSnapshotBeforeRestore: false, force: false },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.restored).toBeDefined();
      expect(body.restored.id).toBe(snapshot.id);
    });

    it('should create safety snapshot before restore by default', async () => {
      const snapshot = createMockSnapshot('testserver', 'Original');

      const response = await app.inject({
        method: 'POST',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`,
        payload: { createSnapshotBeforeRestore: true },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.restored).toBeDefined();
      expect(body.safetySnapshot).toBeDefined();
    });

    it('should return 404 for non-existent snapshot', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/servers/testserver/config-snapshots/nonexistent/restore',
        payload: {},
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 404 if snapshot belongs to different server', async () => {
      const snapshot = createMockSnapshot('myserver', 'Other');

      const response = await app.inject({
        method: 'POST',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`,
        payload: {},
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns 503 and restores nothing when the runtime cannot tell whether the server runs (#669)', async () => {
      const snapshot = createMockSnapshot('testserver', 'To restore');
      const { isServerRunning, restoreSnapshot } = await import('../src/services/config-snapshot-service.js');
      const { RuntimeUnavailableError } = await import('@minecraft-docker/shared');
      vi.mocked(isServerRunning).mockRejectedValueOnce(new RuntimeUnavailableError('docker ps failed: daemon down'));

      const response = await app.inject({
        method: 'POST',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`,
        payload: { createSnapshotBeforeRestore: false },
      });

      expect(response.statusCode).toBe(503);
      expect(JSON.parse(response.body)).toMatchObject({ error: 'ServiceUnavailable' });
      expect(restoreSnapshot).not.toHaveBeenCalled();
    });

    it.each([
      ['fails', async () => { throw new Error('disk full'); }, 500],
      ['misses a file that the restore would overwrite', async () => ({ ...createMockSnapshot('testserver'), files: [], toJSON: () => ({}) }), 409],
    ])('restores nothing when the safety snapshot %s (#1126)', async (_case, create, status) => {
      const snapshot = createMockSnapshot('testserver', 'To restore');
      writeFileSync(join(TEST_SERVERS_DIR, 'testserver', 'server.properties'), 'motd=current');
      const { createSnapshot, restoreSnapshot } = await import('../src/services/config-snapshot-service.js');
      vi.mocked(createSnapshot).mockImplementationOnce(create as never);

      const response = await app.inject({
        method: 'POST', url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`, payload: {},
      });

      expect(response.statusCode, response.body).toBe(status);
      expect(response.json().message).toMatch(/nothing was restored/i);
      expect(restoreSnapshot).not.toHaveBeenCalled();
    });

    it('restores nothing when the server started while the safety snapshot was taken (#1126)', async () => {
      const snapshot = createMockSnapshot('testserver', 'To restore');
      const { isServerRunning, restoreSnapshot } = await import('../src/services/config-snapshot-service.js');
      vi.mocked(isServerRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      const response = await app.inject({
        method: 'POST', url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`, payload: {},
      });

      expect(response.statusCode).toBe(409);
      expect(restoreSnapshot).not.toHaveBeenCalled();
    });

    it('does not rebuild a server that was deleted while the safety snapshot was taken (#1126)', async () => {
      const snapshot = createMockSnapshot('testserver', 'To restore');
      const { checkServerExists, restoreSnapshot } = await import('../src/services/config-snapshot-service.js');
      vi.mocked(checkServerExists).mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: 'POST', url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`, payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(restoreSnapshot).not.toHaveBeenCalled();
    });

    it('answers 503, not 404, when the runtime cannot tell whether the server exists (#1126)', async () => {
      const snapshot = createMockSnapshot('testserver', 'To restore');
      const { checkServerExists } = await import('../src/services/config-snapshot-service.js');
      const { RuntimeUnavailableError } = await import('@minecraft-docker/shared');
      const url = '/api/servers/testserver/config-snapshots';
      for (const request of [
        { method: 'GET', url }, { method: 'POST', url, payload: {} }, { method: 'POST', url: `${url}/${snapshot.id}/restore`, payload: {} },
      ] as const) {
        vi.mocked(checkServerExists).mockRejectedValueOnce(new RuntimeUnavailableError('docker down'));
        expect((await app.inject(request)).statusCode).toBe(503);
      }
    });

    it('does not rebuild a deleted server from its snapshot (#1126)', async () => {
      const snapshot = createMockSnapshot('deleted-server', 'Old');
      const { restoreSnapshot } = await import('../src/services/config-snapshot-service.js');

      const response = await app.inject({
        method: 'POST', url: `/api/servers/deleted-server/config-snapshots/${snapshot.id}/restore`, payload: {},
      });

      expect(response.statusCode).toBe(404);
      expect(restoreSnapshot).not.toHaveBeenCalled();
    });

    it('returns 409 when the restored config.env breaks a world assignment rule (#670)', async () => {
      const snapshot = createMockSnapshot('testserver', 'Old world');
      const { restoreSnapshot } = await import('../src/services/config-snapshot-service.js');
      const { WorldAssignmentError } = await import('@minecraft-docker/shared');
      vi.mocked(restoreSnapshot).mockRejectedValueOnce(
        new WorldAssignmentError('conflict', "World 'held' is assigned to 'beta'", ['beta'])
      );

      const response = await app.inject({
        method: 'POST',
        url: `/api/servers/testserver/config-snapshots/${snapshot.id}/restore`,
        payload: { force: true, createSnapshotBeforeRestore: false },
      });

      expect(response.statusCode).toBe(409);
      expect(JSON.parse(response.body).message).toContain("'beta'");
    });
  });

  // ==========================================================
  // GET /api/config-snapshots/:id1/diff/:id2
  // ==========================================================
  describe('GET /api/config-snapshots/:id1/diff/:id2', () => {
    it('should compare two snapshots', async () => {
      const snap1 = createMockSnapshot('testserver', 'First');
      const snap2 = createMockSnapshot('testserver', 'Second');

      const response = await app.inject({
        method: 'GET',
        url: `/api/config-snapshots/${snap1.id}/diff/${snap2.id}`,
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.baseSnapshotId).toBe(snap1.id);
      expect(body.compareSnapshotId).toBe(snap2.id);
      expect(body.changes).toBeDefined();
      expect(body.summary).toBeDefined();
      expect(body.hasChanges).toBe(true);
    });

    it('should return 404 if first snapshot not found', async () => {
      const snap2 = createMockSnapshot('testserver', 'Second');

      const response = await app.inject({
        method: 'GET',
        url: `/api/config-snapshots/nonexistent/diff/${snap2.id}`,
      });

      expect(response.statusCode).toBe(404);
    });

    it('should return 404 if second snapshot not found', async () => {
      const snap1 = createMockSnapshot('testserver', 'First');

      const response = await app.inject({
        method: 'GET',
        url: `/api/config-snapshots/${snap1.id}/diff/nonexistent`,
      });

      expect(response.statusCode).toBe(404);
    });
  });
});
