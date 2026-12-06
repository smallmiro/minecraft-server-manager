import { describe, it, expect, vi, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  playit: [] as unknown[],
  tailscale: [] as unknown[],
}));

vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@minecraft-docker/shared')>()),
  DockerPlayitAgentAdapter: vi.fn(function (options: unknown) {
    h.playit.push(options);
    return { start: vi.fn(), stop: vi.fn() };
  }),
  DockerTailscaleAgentAdapter: vi.fn(function (options: unknown) {
    h.tailscale.push(options);
    return { start: vi.fn(), stop: vi.fn(), status: vi.fn() };
  }),
}));

import { createApiContainer } from '../src/plugins/container.js';

describe('container child-process env (#902)', () => {
  afterEach(() => {
    delete process.env.MCCTL_TEST_FRESH;
  });

  it.each([
    ['playit', (c: ReturnType<typeof createApiContainer>) => c.playitAgent(), () => h.playit],
    ['tailscale', (c: ReturnType<typeof createApiContainer>) => c.tailscaleAgent(), () => h.tailscale],
  ])('the %s adapter gets an env function that reads the current environment', (_n, build, seen) => {
    const container = createApiContainer();
    try {
      build(container);
      const options = seen().at(-1) as { env?: () => NodeJS.ProcessEnv };
      expect(typeof options.env).toBe('function');
      process.env.MCCTL_TEST_FRESH = 'now';
      expect(options.env!().MCCTL_TEST_FRESH).toBe('now');
    } finally {
      container.close();
    }
  });
});
