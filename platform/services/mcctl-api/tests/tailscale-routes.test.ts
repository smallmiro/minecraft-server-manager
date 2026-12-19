import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { RuntimeUnavailableError, TailscaleError, type TailscaleErrorCode } from '@minecraft-docker/shared';

process.env.AUTH_MODE = 'disabled';
process.env.NODE_ENV = 'test';

vi.mock('../src/services/audit-log-service.js', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { writeAuditLog } from '../src/services/audit-log-service.js';
import { buildApp } from '../src/app.js';

const SENTINEL = 'tskey-auth-SENTINELsecret123-abcdef';
const ADMIN = { 'x-role': 'admin', 'x-user': 'alice' };

const agentStatus = {
  containerStatus: 'running',
  backendState: 'Running',
  hostname: 'mcctl',
  dnsName: 'mcctl.tail1.ts.net',
  tailnetIPv4: '100.64.0.1',
  certDomain: 'mcctl.tail1.ts.net',
  serveConfigured: true,
  online: true,
};
const sync = {
  status: agentStatus,
  consoleUrl: 'https://mcctl.tail1.ts.net',
  hostIps: ['192.168.1.10', '100.64.0.1'],
  rerendered: ['alpha'],
  failed: [],
  recreateNeeded: ['alpha'],
  recreated: ['gamma'],
  routerRecreateNeeded: true,
  routerRecreated: false,
  proxyProtocol: true,
  proxyProtocolPending: false,
  warnings: [],
};
const setupResult = {
  ...sync,
  composeService: 'added',
  fixedIPv4: '172.28.255.254',
};

describe('Tailscale routes (#902)', () => {
  let app: FastifyInstance;
  const setup = vi.fn();
  const start = vi.fn();
  const stop = vi.fn();
  const status = vi.fn();
  const routerEnv = vi.fn();
  const files = {
    readEnv: vi.fn(),
    loadConfig: vi.fn(),
    routerHasProxyEnv: () => true,
  };

  beforeEach(async () => {
    vi.mocked(writeAuditLog).mockClear();
    setup.mockReset().mockResolvedValue(setupResult);
    start.mockReset().mockResolvedValue(sync);
    stop.mockReset().mockResolvedValue(undefined);
    status.mockReset().mockResolvedValue(agentStatus);
    routerEnv.mockReset().mockResolvedValue(null);
    files.readEnv.mockReset().mockReturnValue(
      new Map([
        ['TAILSCALE_AUTH_KEY', SENTINEL],
        ['TAILSCALE_HOSTNAME', 'mcctl'],
        ['TAILSCALE_CONSOLE_URL', 'https://mcctl.tail1.ts.net'],
      ])
    );
    files.loadConfig.mockReset().mockReturnValue({ tailscaleEnabled: true });
    app = await buildApp({
      logger: true,
      container: {
        tailscaleAgent: () => ({ status, routerEnv }) as never,
        tailscaleFiles: () => files as never,
        setupTailscaleUseCase: () => ({ execute: setup }),
        startTailscaleUseCase: () => ({ execute: start }),
        stopTailscaleUseCase: () => ({ execute: stop }),
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const post = (url: string, headers: Record<string, string>, payload: unknown = {}) =>
    app.inject({ method: 'POST', url, headers, payload: payload as never });

  describe('GET /api/tailscale/status', () => {
    it('returns agent status plus .env state, never the key', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/tailscale/status' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        configured: true,
        hostname: 'mcctl',
        consoleUrl: 'https://mcctl.tail1.ts.net',
        agent: agentStatus,
        proxyProtocol: false,
        proxyProtocolPending: false,
      });
      expect(res.body).not.toContain(SENTINEL);
    });

    it('serializes Docker states outside ContainerStatusSchema (status, start, setup)', async () => {
      const removing = { ...agentStatus, containerStatus: 'removing' };
      status.mockResolvedValue(removing);
      start.mockResolvedValue({ ...sync, status: removing });
      setup.mockResolvedValue({ ...setupResult, status: removing });
      const get = await app.inject({ method: 'GET', url: '/api/tailscale/status' });
      expect(get.statusCode).toBe(200);
      expect(get.json().agent.containerStatus).toBe('removing');
      expect((await post('/api/tailscale/start', ADMIN)).json().status.containerStatus).toBe('removing');
      expect((await post('/api/tailscale/setup', ADMIN, {})).json().status.containerStatus).toBe('removing');
    });

    it('strips authUrl unless the caller is admin', async () => {
      status.mockResolvedValue({ ...agentStatus, backendState: 'NeedsLogin', authUrl: 'https://login.tailscale.com/a/secret' });
      const anon = await app.inject({ method: 'GET', url: '/api/tailscale/status' });
      expect(anon.json().agent).not.toHaveProperty('authUrl');
      expect(anon.body).not.toContain('login.tailscale.com');
      const user = await app.inject({ method: 'GET', url: '/api/tailscale/status', headers: { 'x-role': 'user' } });
      expect(user.body).not.toContain('login.tailscale.com');
      const admin = await app.inject({ method: 'GET', url: '/api/tailscale/status', headers: ADMIN });
      expect(admin.json().agent.authUrl).toBe('https://login.tailscale.com/a/secret');
    });

    it('reports configured:false and null env values when nothing is set up', async () => {
      files.loadConfig.mockReturnValue(null);
      files.readEnv.mockReturnValue(new Map());
      const res = await app.inject({ method: 'GET', url: '/api/tailscale/status' });
      expect(res.json()).toMatchObject({ configured: false, hostname: null, consoleUrl: null });
    });

    it('reports PROXY as pending when the router is stopped', async () => {
      files.readEnv.mockReturnValue(new Map([
        ['ROUTER_RECEIVE_PROXY_PROTOCOL', 'true'],
        ['TAILSCALE_IPV4', '172.28.255.254'],
      ]));
      status.mockResolvedValue({ ...agentStatus, serveProxyProtocol: true });
      routerEnv.mockResolvedValue({ running: false, receive: true, trusted: ['172.28.255.254/32'] });

      const res = await app.inject({ method: 'GET', url: '/api/tailscale/status' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
    });

    it('503 when the runtime cannot be asked', async () => {
      status.mockRejectedValue(new RuntimeUnavailableError('docker down'));
      expect((await app.inject({ method: 'GET', url: '/api/tailscale/status' })).statusCode).toBe(503);
    });
  });

  describe('admin check on every POST', () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['no x-role', {}],
      ['user role', { 'x-role': 'user' }],
      ['unknown role', { 'x-role': 'superadmin' }],
      ['uppercase role', { 'x-role': 'Admin' }],
    ];
    for (const url of ['/api/tailscale/setup', '/api/tailscale/start', '/api/tailscale/stop']) {
      it.each(cases)(`403 on ${url} with %s`, async (_name, headers) => {
        const res = await post(url, headers, url.endsWith('setup') ? { authKey: SENTINEL } : {});
        expect(res.statusCode).toBe(403);
        expect(res.body).not.toContain(SENTINEL);
        expect(setup).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        expect(stop).not.toHaveBeenCalled();
      });
    }

    it('403 comes before body validation', async () => {
      const res = await post('/api/tailscale/setup', {}, { authKey: 123 });
      expect(res.statusCode).toBe(403);
    });
  });

  it('starts server-side OAuth registration without putting the provisioning token in settings or audit', async () => {
    const provisioningToken = 'oauth.test.single-use';
    const url = '/api/tailscale/setup/oauth';
    expect((await post(url, { 'x-role': 'user' }, { provisioningToken })).statusCode).toBe(403);

    const response = await post(url, ADMIN, { provisioningToken, hostname: 'oauth-node' });
    expect(response.statusCode).toBe(202);
    expect(response.body).not.toContain(provisioningToken);
    await vi.waitFor(() => expect(setup).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'oauth-node' }),
      expect.objectContaining({ provisioningToken }),
    ));
    const status = await app.inject({ url: '/api/tailscale/status', headers: ADMIN });
    expect(status.body).not.toContain(provisioningToken);
    expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain(provisioningToken);
  });

  describe('POST /api/tailscale/setup', () => {
    it('returns a browser operation before completion and exposes progress to admins', async () => {
      const authUrl = 'https://login.tailscale.com/a/remote-api';
      let complete!: () => void;
      setup.mockImplementation((_input, progress) => {
        progress.onStatus({ ...agentStatus, backendState: 'NeedsLogin', authUrl });
        return new Promise((resolve) => { complete = () => resolve(setupResult); });
      });

      const response = await post('/api/tailscale/setup', ADMIN, { login: 'browser' });
      expect(response.statusCode).toBe(202);
      try {
        const get = await app.inject({ url: '/api/tailscale/status', headers: ADMIN });
        expect(get.json().registration).toMatchObject({ id: response.json().id, phase: 'waiting_for_login', authUrl });
        const user = await app.inject({ url: '/api/tailscale/status', headers: { 'x-role': 'user' } });
        expect(user.body).not.toContain(authUrl);
        expect((await post('/api/tailscale/stop', ADMIN)).statusCode).toBe(409);
      } finally {
        complete?.();
      }
      await vi.waitFor(async () => {
        const get = await app.inject({ url: '/api/tailscale/status', headers: ADMIN });
        expect(get.json().registration).toMatchObject({ phase: 'complete', result: { consoleUrl: sync.consoleUrl } });
      });
    });

    it('passes authKey and hostname to the use case and audits without the key', async () => {
      const res = await post('/api/tailscale/setup', ADMIN, { authKey: SENTINEL, hostname: 'mcctl' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(setupResult);
      expect(setup).toHaveBeenCalledWith({ authKey: SENTINEL, hostname: 'mcctl', proxyProtocol: true, recreateRouter: false });
      expect(writeAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'tailscale.setup',
          actor: 'api:alice',
          targetName: 'tailscale',
          status: 'success',
        })
      );
      expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain(SENTINEL);
    });

    it('works without authKey', async () => {
      expect((await post('/api/tailscale/setup', ADMIN, {})).statusCode).toBe(200);
      expect(setup).toHaveBeenCalledWith({ authKey: undefined, hostname: undefined, proxyProtocol: true, recreateRouter: false });
    });

    it('passes proxyProtocol and recreateRouter through, and answers the router fields (#900)', async () => {
      setup.mockResolvedValue({ ...setupResult, proxyProtocol: false, routerRecreated: true });
      const res = await post('/api/tailscale/setup', ADMIN, { proxyProtocol: false, recreateRouter: true });
      expect(setup).toHaveBeenCalledWith({ authKey: undefined, hostname: undefined, proxyProtocol: false, recreateRouter: true });
      expect(res.json()).toMatchObject({
        proxyProtocol: false,
        routerRecreateNeeded: true,
        routerRecreated: true,
        recreated: ['gamma'],
      });
      expect(vi.mocked(writeAuditLog).mock.calls[0][0].details).toMatchObject({
        proxyProtocol: false,
        recreateRouter: true,
        routerRecreated: true,
      });
    });

    it('400 on a non-boolean proxyProtocol or recreateRouter', async () => {
      expect((await post('/api/tailscale/setup', ADMIN, { proxyProtocol: 'maybe' })).statusCode).toBe(400);
      expect((await post('/api/tailscale/setup', ADMIN, { recreateRouter: 'now' })).statusCode).toBe(400);
    });

    it('start also answers recreated, the router and PROXY fields', async () => {
      start.mockResolvedValue({ ...sync, proxyProtocol: false, proxyProtocolPending: true, routerRecreated: false });
      const res = await post('/api/tailscale/start', ADMIN);
      expect(res.json()).toMatchObject({
        recreated: ['gamma'],
        routerRecreateNeeded: true,
        routerRecreated: false,
        proxyProtocol: false,
        proxyProtocolPending: true,
      });
    });

    it('setup answers proxyProtocolPending', async () => {
      setup.mockResolvedValue({ ...setupResult, proxyProtocol: false, proxyProtocolPending: true });
      expect((await post('/api/tailscale/setup', ADMIN)).json()).toMatchObject({ proxyProtocol: false, proxyProtocolPending: true });
    });

    it('start passes recreateRouter to the use case and audits it; a start without a body still works', async () => {
      await app.inject({ method: 'POST', url: '/api/tailscale/start?recreateRouter=true', headers: ADMIN });
      expect(start).toHaveBeenLastCalledWith({ recreateRouter: true });
      expect(vi.mocked(writeAuditLog).mock.calls.at(-1)![0].details).toMatchObject({ recreateRouter: true, routerRecreated: false });
      const bare = await app.inject({ method: 'POST', url: '/api/tailscale/start', headers: ADMIN });
      expect(bare.statusCode).toBe(200);
      expect(start).toHaveBeenLastCalledWith({ recreateRouter: false });
      expect((await app.inject({ method: 'POST', url: '/api/tailscale/start?recreateRouter=now', headers: ADMIN })).statusCode).toBe(400);
    });

    it('falls back to api:console when X-User is absent', async () => {
      await post('/api/tailscale/setup', { 'x-role': 'admin' }, {});
      expect(vi.mocked(writeAuditLog).mock.calls[0][0].actor).toBe('api:console');
    });

    it('never leaks the key into responses, logs or audit entries, even on failure', async () => {
      const logged: string[] = [];
      for (const level of ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const) {
        const original = app.log[level].bind(app.log);
        vi.spyOn(app.log, level).mockImplementation(((...args: unknown[]) => {
          // req/res are the raw request objects here; pino's serializers keep only method, url, headers and status
          logged.push(
            JSON.stringify(args, (k, v) =>
              v instanceof Error ? { m: v.message, s: v.stack } : k === 'req' || k === 'res' ? undefined : v
            )
          );
          return original(...(args as [never]));
        }) as never);
      }
      setup.mockRejectedValue(new TailscaleError('auth_key_invalid', 'Tailscale rejected the auth key (invalid or expired): create a new one'));
      const res = await post('/api/tailscale/setup', ADMIN, { authKey: SENTINEL });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(SENTINEL);
      expect(logged.length).toBeGreaterThan(0);
      expect(logged.join('\n')).not.toContain(SENTINEL);
      expect(JSON.stringify(vi.mocked(writeAuditLog).mock.calls)).not.toContain(SENTINEL);
    });

    it('400 on a malformed body (empty key)', async () => {
      expect((await post('/api/tailscale/setup', ADMIN, { authKey: '' })).statusCode).toBe(400);
    });
  });

  describe('start and stop', () => {
    it('start returns the sync result and audits', async () => {
      const res = await post('/api/tailscale/start', ADMIN);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(sync);
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'tailscale.start', status: 'success', actor: 'api:alice' }));
    });

    it('stop answers 409 not_set_up before touching compose when setup has not run', async () => {
      files.loadConfig.mockReturnValue(null);
      const res = await post('/api/tailscale/stop', ADMIN);
      expect(res.statusCode).toBe(409);
      expect(res.json().message).toBeTruthy();
      expect(stop).not.toHaveBeenCalled();
      expect(writeAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'tailscale.stop', status: 'failure' })
      );
    });

    it('stop returns success and audits', async () => {
      const res = await post('/api/tailscale/stop', ADMIN);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ success: true });
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'tailscale.stop', status: 'success' }));
    });
  });

  describe('overlapping requests', () => {
    it('answers 409 busy while another setup/start/stop runs, then frees the guard', async () => {
      let release!: () => void;
      start.mockImplementation(() => new Promise((resolve) => { release = () => resolve(sync); }));
      const first = post('/api/tailscale/start', ADMIN);
      await vi.waitFor(() => expect(start).toHaveBeenCalled());
      for (const url of ['/api/tailscale/setup', '/api/tailscale/start', '/api/tailscale/stop']) {
        const res = await post(url, ADMIN, {});
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ error: 'busy' });
        expect(res.json().message).toBeTruthy();
      }
      expect(setup).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      release();
      expect((await first).statusCode).toBe(200);
      start.mockResolvedValue(sync);
      expect((await post('/api/tailscale/start', ADMIN)).statusCode).toBe(200);
    });

    it('frees the guard after a failure', async () => {
      start.mockRejectedValueOnce(new TailscaleError('start_failed', 'x'));
      expect((await post('/api/tailscale/start', ADMIN)).statusCode).toBe(502);
      expect((await post('/api/tailscale/start', ADMIN)).statusCode).toBe(200);
    });
  });

  describe('error mapping', () => {
    const table: Array<[TailscaleErrorCode, number]> = [
      ['invalid_input', 400],
      ['auth_key_invalid', 400],
      ['auth_key_required', 400],
      ['not_initialized', 409],
      ['not_set_up', 409],
      ['compose_refused', 409],
      ['login_timeout', 504],
      ['start_failed', 502],
    ];
    it.each(table)('%s -> %i with a message, audited as failure', async (code, httpStatus) => {
      start.mockRejectedValue(new TailscaleError(code, `message for ${code}`));
      const res = await post('/api/tailscale/start', ADMIN);
      expect(res.statusCode).toBe(httpStatus);
      expect(res.json().message).toBe(`message for ${code}`);
      expect(writeAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'tailscale.start', status: 'failure', errorMessage: `message for ${code}` })
      );
    });

    it('RuntimeUnavailableError -> 503', async () => {
      stop.mockRejectedValue(new RuntimeUnavailableError('docker down'));
      const res = await post('/api/tailscale/stop', ADMIN);
      expect(res.statusCode).toBe(503);
      expect(res.json().message).toBeTruthy();
      expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'tailscale.stop', status: 'failure' }));
    });

    it('audits only a generic message for errors that are not TailscaleError', async () => {
      setup.mockRejectedValue(new Error(`compose said ${SENTINEL}`));
      const res = await post('/api/tailscale/setup', ADMIN, {});
      expect(res.statusCode).toBe(500);
      const entry = vi.mocked(writeAuditLog).mock.calls[0][0];
      expect(entry.status).toBe('failure');
      expect(entry.errorMessage).toBe(res.json().message);
      expect(JSON.stringify(entry)).not.toContain(SENTINEL);
    });

    it('an unexpected error -> 500 with a generic message', async () => {
      setup.mockRejectedValue(new Error('boom'));
      const res = await post('/api/tailscale/setup', ADMIN, {});
      expect(res.statusCode).toBe(500);
      expect(res.json().message).toBeTruthy();
    });
  });

  it('lists the routes in OpenAPI', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });
    const paths = Object.keys(res.json().paths);
    expect(paths).toEqual(expect.arrayContaining(['/api/tailscale/status', '/api/tailscale/setup', '/api/tailscale/start', '/api/tailscale/stop']));
  });
});
