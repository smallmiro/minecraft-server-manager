import { beforeEach, expect, it, vi } from 'vitest';

const docker = vi.hoisted(() => ({ status: 'exited', cached: 'exited' }));
vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('@minecraft-docker/shared')>(),
  invalidateContainerStates: () => { docker.cached = docker.status; },
  getContainerStatusAsync: async () => docker.cached,
}));

import { isServerRunning } from '../src/services/config-snapshot-service.js';

beforeEach(() => { docker.cached = 'exited'; });

// The mocks answer from a cache, as shared does for two seconds (#1126).
it.each([['running', true], ['paused', true], ['restarting', true], ['exited', false], ['not_found', false]])(
  'isServerRunning reads the current state %s', async (status, running) => {
    docker.status = status;
    expect(await isServerRunning('s')).toBe(running);
  });
