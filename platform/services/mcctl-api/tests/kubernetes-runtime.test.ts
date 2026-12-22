import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimeUnavailableError, type IContainerRuntimePort, type IServerConsolePort } from '@minecraft-docker/shared';
import { buildApp } from '../src/app.js';
import { createApiContainer } from '../src/plugins/container.js';

afterEach(() => vi.unstubAllEnvs());

describe('Kubernetes API runtime selection', () => {
  it('rejects unknown runtimes and missing or invalid server namespaces', () => {
    vi.stubEnv('MCCTL_RUNTIME', 'bad');
    expect(() => createApiContainer()).toThrow(/MCCTL_RUNTIME/);
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    for (const ns of ['', 'Server_NS', 'a/b']) {
      vi.stubEnv('MCCTL_SERVER_NAMESPACE', ns);
      expect(() => createApiContainer()).toThrow(/MCCTL_SERVER_NAMESPACE/);
    }
  });

  async function cluster() {
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_SERVER_NAMESPACE', 'games');
    const states = new Map([['mc-probe', { status: 'running', health: 'healthy', hostname: 'probe.example.test' }]]);
    const runtime = {
      listStates: vi.fn(async () => states),
      getStatusAsync: vi.fn(async (name: string) => states.get(name)?.status ?? 'not_found'),
      getLogsAsync: vi.fn(async () => 'ready'),
      start: vi.fn(async () => ({ success: false, reason: 'not_found' })),
      restart: vi.fn(async () => ({ success: false, reason: 'unavailable' })),
      stop: vi.fn(async () => ({ success: true })),
    };
    const command = vi.fn(async () => ({ stdout: 'ok', stderr: '', exitCode: 0 }));
    const app = await buildApp({ logger: false, container: {
      serverSpecs: undefined,
      containerRuntime: () => runtime as unknown as IContainerRuntimePort,
      serverConsole: () => ({ command, listPlayers: async () => null }) as unknown as IServerConsolePort,
    }});
    return { app, runtime, command };
  }

  it('uses injected reads and actions without a local server or Docker', async () => {
    const { app, runtime, command } = await cluster();
    try {
      expect((await app.inject('/api/servers')).json()).toMatchObject({ servers: [{ name: 'probe' }], total: 1 });
      expect((await app.inject('/api/servers/probe')).json().server).toMatchObject({ hostname: 'probe.example.test' });
      expect((await app.inject('/api/servers-status')).json()).toMatchObject([{ serverName: 'probe', status: 'running' }]);
      expect((await app.inject('/api/servers/probe/status')).json()).toMatchObject({ health: 'healthy' });
      expect((await app.inject('/api/servers/probe/logs?lines=4')).json()).toMatchObject({ logs: 'ready' });
      expect(runtime.getLogsAsync).toHaveBeenCalledWith('mc-probe', 4);
      const exec = (cmd: string) => app.inject({ method: 'POST', url: '/api/servers/probe/exec', payload: { command: cmd } });
      expect((await exec('list')).json()).toMatchObject({ success: true, output: 'ok' });
      command.mockResolvedValueOnce({ stdout: '', stderr: 'private diagnostic', exitCode: 1 });
      const failed = await exec('list');
      expect(failed.statusCode).toBe(503);
      expect(failed.body).not.toContain('private diagnostic');
      expect((await app.inject({ method: 'POST', url: '/api/servers/probe/stop' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('separates missing workloads from a Kubernetes outage', async () => {
    const { app, runtime } = await cluster();
    try {
      expect((await app.inject('/api/servers/ghost')).statusCode).toBe(404);
      expect((await app.inject({ method: 'POST', url: '/api/servers/ghost/start' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'POST', url: '/api/servers/probe/restart' })).statusCode).toBe(503);
      runtime.listStates.mockRejectedValue(new RuntimeUnavailableError('denied'));
      runtime.getStatusAsync.mockRejectedValue(new RuntimeUnavailableError('denied'));
      for (const url of ['/api/servers', '/api/servers-status', '/api/servers/probe/status', '/api/servers/probe/logs']) {
        const response = await app.inject(url);
        expect(response.statusCode).toBe(503);
        expect(response.headers['retry-after']).toBe('5');
      }
    } finally {
      await app.close();
    }
  });
});
