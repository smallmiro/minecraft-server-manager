import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

const states = vi.hoisted(() => ({ next: [] as string[], fresh: 0 }));
vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@minecraft-docker/shared')>(),
  serverExistsAsync: async () => true,
  invalidateContainerStates: () => { states.fresh++; },
  getContainerStatusAsync: async () => states.next.shift() ?? 'exited',
}));

/** The route on a real file system: server-config.test.ts mocks fs. */
describe('world reset guards (#1126)', () => {
  let root: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-world-reset-'));
    vi.stubEnv('MCCTL_ROOT', root);
    vi.stubEnv('AUTH_MODE', 'disabled');
    const { buildApp } = await import('../src/app.js');
    app = await buildApp({
      container: { worldManagementUseCase: () => ({ planWorldReset: async () => ({ world: 'w' }) }) as never },
    });
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    states.next = [];
    states.fresh = 0;
    for (const dir of ['worlds', 'elsewhere', 'disk']) rmSync(join(root, dir), { recursive: true, force: true });
    mkdirSync(join(root, 'elsewhere', 'w'), { recursive: true });
    writeFileSync(join(root, 'elsewhere', 'w', 'level.dat'), 'x');
  });

  const reset = () => app.inject({ method: 'POST', url: '/api/servers/s/world/reset' });

  it('wipes the world of a stopped server, also when worlds/ itself is a link to another disk', async () => {
    symlinkSync(join(root, 'elsewhere'), join(root, 'worlds'));
    const res = await reset();
    expect(res.statusCode, res.body).toBe(200);
    expect(existsSync(join(root, 'elsewhere', 'w', 'level.dat'))).toBe(false);
    expect(states.fresh).toBe(2); // both checks ask Docker again
  });

  it('refuses a world that is a link out of worlds/', async () => {
    mkdirSync(join(root, 'worlds'));
    symlinkSync(join(root, 'elsewhere', 'w'), join(root, 'worlds', 'w'));
    expect((await reset()).statusCode).toBe(409);
    expect(existsSync(join(root, 'elsewhere', 'w', 'level.dat'))).toBe(true);
  });

  it('compares the folders that the system opens', async () => {
    // The system follows bridge before "..", so worlds is disk/store, where w leads elsewhere.
    mkdirSync(join(root, 'disk', 'sub'), { recursive: true });
    mkdirSync(join(root, 'disk', 'store'));
    symlinkSync(join(root, 'elsewhere', 'w'), join(root, 'disk', 'store', 'w'));
    mkdirSync(join(root, 'store', 'w'), { recursive: true });
    symlinkSync('disk/sub', join(root, 'bridge'));
    symlinkSync('bridge/../store', join(root, 'worlds'));
    expect((await reset()).statusCode).toBe(409);
    expect(existsSync(join(root, 'elsewhere', 'w', 'level.dat'))).toBe(true);
  });

  it('refuses a world that is a link to the world of another server', async () => {
    mkdirSync(join(root, 'worlds', 'other'), { recursive: true });
    writeFileSync(join(root, 'worlds', 'other', 'level.dat'), 'x');
    symlinkSync('other', join(root, 'worlds', 'w'));
    expect((await reset()).statusCode).toBe(409);
    expect(existsSync(join(root, 'worlds', 'other', 'level.dat'))).toBe(true);
  });

  it('refuses when the server started after the first check', async () => {
    symlinkSync(join(root, 'elsewhere'), join(root, 'worlds'));
    states.next = ['exited', 'running'];
    expect((await reset()).statusCode).toBe(409);
    expect(existsSync(join(root, 'elsewhere', 'w', 'level.dat'))).toBe(true);
  });
});
