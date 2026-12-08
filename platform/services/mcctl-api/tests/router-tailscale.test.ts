import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

process.env.AUTH_MODE = 'disabled';
process.env.NODE_ENV = 'test';

vi.mock('@minecraft-docker/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@minecraft-docker/shared')>()),
  getRouterDetailInfoAsync: vi.fn(),
  getAvahiStatusAsync: vi.fn().mockReturnValue('running'),
  getPlayitAgentStatus: vi.fn().mockRejectedValue(new Error('no playit')),
}));
vi.mock('../src/services/audit-log-service.js', () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }));

import { getRouterDetailInfoAsync } from '@minecraft-docker/shared';
import { buildApp } from '../src/app.js';
import { buildRouterStatusPayload, routerStatusChangeKey } from '../src/routes/router.js';

const agentStatus = {
  containerStatus: 'running',
  backendState: 'Running',
  hostname: 'mcctl',
  dnsName: 'mcctl.tail1.ts.net',
  tailnetIPv4: '100.64.0.1',
  certDomain: null,
  serveConfigured: true,
  serveProxyProtocol: true,
  online: true,
};

describe('router status tailscale summary (#902)', () => {
  let app: FastifyInstance;
  const status = vi.fn();
  const routerEnv = vi.fn();
  const files = { loadConfig: vi.fn(), readEnv: vi.fn(), routerHasProxyEnv: vi.fn().mockReturnValue(true) };
  const accepting = { running: true, receive: true, trusted: ['100.64.0.1/32'] };

  beforeEach(async () => {
    vi.mocked(getRouterDetailInfoAsync).mockResolvedValue({
      name: 'mc-router', status: 'running', health: 'healthy', port: 25565, routes: [],
    } as never);
    status.mockReset().mockResolvedValue(agentStatus);
    routerEnv.mockReset().mockResolvedValue(accepting);
    files.loadConfig.mockReset().mockReturnValue({ tailscaleEnabled: true });
    files.readEnv.mockReset().mockReturnValue(
      new Map([['TAILSCALE_CONSOLE_URL', 'https://mcctl.tail1.ts.net'], ['ROUTER_RECEIVE_PROXY_PROTOCOL', 'true'], ['TAILSCALE_IPV4', '100.64.0.1']])
    );
    app = await buildApp({
      logger: false,
      container: { tailscaleAgent: () => ({ status, routerEnv }) as never, tailscaleFiles: () => files as never },
    });
    await app.ready();
  });

  afterEach(() => app.close());

  const get = async () => (await app.inject({ method: 'GET', url: '/api/router/status' })).json();

  it('includes tailscale when set up', async () => {
    expect((await get()).tailscale).toEqual({
      running: true,
      dnsName: 'mcctl.tail1.ts.net',
      tailnetIPv4: '100.64.0.1',
      consoleUrl: 'https://mcctl.tail1.ts.net',
      proxyProtocol: true,
      proxyProtocolPending: false,
    });
  });

  it('never carries authUrl', async () => {
    status.mockResolvedValue({ ...agentStatus, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/secret' });
    const res = await app.inject({ method: 'GET', url: '/api/router/status', headers: { 'x-role': 'admin' } });
    expect(res.body).not.toContain('login.tailscale.com');
  });

  it('proxyProtocol is false unless ROUTER_RECEIVE_PROXY_PROTOCOL is exactly true', async () => {
    files.readEnv.mockReturnValue(new Map([['ROUTER_RECEIVE_PROXY_PROTOCOL', 'yes'], ['TAILSCALE_IPV4', '100.64.0.1']]));
    expect((await get()).tailscale).toMatchObject({ proxyProtocol: false, consoleUrl: null });
  });

  it('PROXY is pending while the running router does not accept the sidecar (#942)', async () => {
    routerEnv.mockResolvedValue({ running: true, receive: false, trusted: [] });
    expect((await get()).tailscale).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
    routerEnv.mockResolvedValue(null);
    expect((await get()).tailscale).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
  });

  it('PROXY is pending while serve does not send it yet, even when the router accepts (#942)', async () => {
    status.mockResolvedValue({ ...agentStatus, serveProxyProtocol: false });
    expect((await get()).tailscale).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
  });

  it('PROXY is neither on nor pending when .env has it off (#942)', async () => {
    files.readEnv.mockReturnValue(new Map([['TAILSCALE_IPV4', '100.64.0.1']]));
    expect((await get()).tailscale).toMatchObject({ proxyProtocol: false, proxyProtocolPending: false });
  });

  it('running is false while the sidecar is stopped', async () => {
    status.mockResolvedValue({ ...agentStatus, containerStatus: 'exited', backendState: null, dnsName: null, tailnetIPv4: null });
    expect((await get()).tailscale).toMatchObject({ running: false, dnsName: null });
  });

  it('omits tailscale when not set up, without asking the runtime', async () => {
    files.loadConfig.mockReturnValue(null);
    const body = await get();
    expect(body).not.toHaveProperty('tailscale');
    expect(status).not.toHaveBeenCalled();
  });

  it('omits tailscale when the lookup fails', async () => {
    status.mockRejectedValue(new Error('docker down'));
    const res = await app.inject({ method: 'GET', url: '/api/router/status' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toHaveProperty('tailscale');
  });

  it('the SSE payload builder produces the same field and the change key reacts to it', async () => {
    const log = { warn: vi.fn() };
    const container = { tailscaleAgent: () => ({ status, routerEnv }) as never, tailscaleFiles: () => files as never };
    const withTs = await buildRouterStatusPayload(log, container);
    expect(withTs.tailscale?.dnsName).toBe('mcctl.tail1.ts.net');
    files.loadConfig.mockReturnValue(null);
    const without = await buildRouterStatusPayload(log, container);
    expect(routerStatusChangeKey(withTs)).not.toBe(routerStatusChangeKey(without));
  });
});
