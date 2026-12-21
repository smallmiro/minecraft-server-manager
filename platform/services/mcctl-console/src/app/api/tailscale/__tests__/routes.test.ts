import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ cookie: 'session=test' })),
}));

vi.mock('@/lib/auth-utils', () => {
  class AuthError extends Error {
    statusCode: number;
    constructor(message: string, statusCode = 401) {
      super(message);
      this.statusCode = statusCode;
    }
  }
  return { requireAuth: vi.fn(), requireAdmin: vi.fn(), AuthError };
});

const client = {
  getTailscaleStatus: vi.fn(),
  setupTailscale: vi.fn(),
  registerTailscaleOAuth: vi.fn(),
  startTailscale: vi.fn(),
  stopTailscale: vi.fn(),
};
const createClient = vi.fn((_ctx: unknown) => client);

vi.mock('@/adapters/McctlApiAdapter', () => {
  class McctlApiError extends Error {
    statusCode: number;
    error: string;
    constructor(statusCode: number, error: string, message: string) {
      super(message);
      this.statusCode = statusCode;
      this.error = error;
    }
  }
  return { createMcctlApiClient: (ctx: unknown) => createClient(ctx), McctlApiError };
});

import { GET as oauthCallback } from '../oauth/callback/route';
import { GET as getStatus } from '../status/route';
import { POST as setup } from '../setup/route';
import { POST as start } from '../start/route';
import { POST as stop } from '../stop/route';
import { requireAuth, requireAdmin, AuthError } from '@/lib/auth-utils';
import { McctlApiError } from '@/adapters/McctlApiAdapter';

const admin = { session: { id: 'admin-test' }, user: { name: '오준환', email: 'a@b.c', role: 'admin' } };
const jsonReq = (body: unknown) =>
  new Request('http://x/api/tailscale/setup', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuth).mockResolvedValue(admin as never);
  vi.mocked(requireAdmin).mockResolvedValue(admin as never);
});

it('blocks host Tailscale operations and OAuth in Kubernetes', async () => {
  vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
  try {
    expect((await start()).status).toBe(501);
    expect((await setup(jsonReq({ login: 'oauth' }))).status).toBe(501);
    expect((await oauthCallback(new Request('http://x/api/tailscale/oauth/callback'))).status).toBe(501);
    expect(createClient).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

describe('GET /api/tailscale/status', () => {
  it('requires a session only and forwards ASCII-safe X-User + role', async () => {
    client.getTailscaleStatus.mockResolvedValue({ configured: false });
    const res = await getStatus();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false });
    expect(requireAdmin).not.toHaveBeenCalled();
    expect(createClient).toHaveBeenCalledWith({ username: 'a@b.c', role: 'admin' });
  });

  it('401 without a session', async () => {
    vi.mocked(requireAuth).mockRejectedValue(new AuthError('Unauthorized', 401));
    expect((await getStatus()).status).toBe(401);
  });
});

describe.each([
  ['setup', () => setup(jsonReq({ authKey: 'tskey-x' })), 'setupTailscale'],
  ['start', () => start(), 'startTailscale'],
  ['stop', () => stop(), 'stopTailscale'],
] as const)('POST /api/tailscale/%s', (_n, call, method) => {
  it('403 for non-admins and never calls the API', async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new AuthError('Forbidden: Admin access required', 403));
    const res = await call();
    expect(res.status).toBe(403);
    expect(client[method]).not.toHaveBeenCalled();
  });

  it('passes upstream error status and message through', async () => {
    client[method].mockRejectedValue(new McctlApiError(409, 'busy', 'Another Tailscale operation is running'));
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'busy', message: 'Another Tailscale operation is running' });
  });

  it('returns the result', async () => {
    client[method].mockResolvedValue({ ok: 1 });
    const res = await call();
    expect(await res.json()).toEqual({ ok: 1 });
  });
});

describe('POST /api/tailscale/setup body', () => {
  it('forwards only the known fields', async () => {
    client.setupTailscale.mockResolvedValue({});
    await setup(jsonReq({ authKey: 'k', hostname: 'h', proxyProtocol: true, recreateRouter: false, evil: 1 }));
    expect(client.setupTailscale).toHaveBeenCalledWith({
      authKey: 'k', hostname: 'h', proxyProtocol: true, recreateRouter: false,
    });
  });

  it('checks admin before parsing the body', async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new AuthError('Forbidden: Admin access required', 403));
    const res = await setup(new Request('http://x', { method: 'POST', body: '{' }));
    expect(res.status).toBe(403);
  });

  it('400 on invalid JSON', async () => {
    const res = await setup(new Request('http://x', { method: 'POST', body: '{' }));
    expect(res.status).toBe(400);
  });
});


describe('Tailscale OAuth device provisioning', () => {
  const origin = 'https://console.example.test';
  const redirectUri = `${origin}/api/tailscale/oauth/callback`;
  let secretDir: string;
  const begin = () => setup(new Request(`${origin}/api/tailscale/setup`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: 'oauth', hostname: 'remote-mcctl' }),
  }));
  const callback = (state: string) => oauthCallback(new Request(`${redirectUri}?state=${state}&code=one-time-code`));

  beforeEach(() => {
    secretDir = mkdtempSync(join(tmpdir(), 'mcctl-oauth-console-test-'));
    const path = join(secretDir, 'client-secret');
    writeFileSync(path, 'test-secret', { mode: 0o600 });
    vi.stubEnv('MCCTL_TAILSCALE_OAUTH_CLIENT_ID', 'one-app');
    vi.stubEnv('MCCTL_TAILSCALE_OAUTH_CLIENT_SECRET_FILE', path);
    vi.stubEnv('MCCTL_TAILSCALE_OAUTH_REDIRECT_URI', redirectUri);
    client.registerTailscaleOAuth.mockResolvedValue({ id: 'registration-test' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(secretDir, { recursive: true, force: true });
  });

  it('exchanges a code only once within the original admin session and returns to Settings', async () => {
    const fetchToken = vi.fn().mockResolvedValue(Response.json({ access_token: 'one-use-node-token' }));
    vi.stubGlobal('fetch', fetchToken);
    const beginResponse = await begin();
    expect(beginResponse.status).toBe(200);
    const authorize = new URL((await beginResponse.json()).authorizeUrl);
    expect(authorize.origin).toBe('https://login.tailscale.com');
    expect(authorize.searchParams.get('scope')).toBe('auth_keys:create:once');
    expect(authorize.searchParams.get('redirect_uri')).toBe(redirectUri);
    const state = authorize.searchParams.get('state')!;

    vi.mocked(requireAdmin).mockResolvedValueOnce({ ...admin, session: { id: 'another-session' } } as never);
    expect((await callback(state)).headers.get('location')).toContain('tailscaleOAuth=invalid');
    expect(fetchToken).not.toHaveBeenCalled();

    const accepted = await callback(state);
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get('location')).toBe(`${origin}/settings?tailscaleOAuth=started#tailscale`);
    expect(client.registerTailscaleOAuth).toHaveBeenCalledWith('one-use-node-token', { hostname: 'remote-mcctl' });
    expect(await accepted.text()).not.toContain('one-use-node-token');

    expect((await callback(state)).headers.get('location')).toContain('tailscaleOAuth=invalid');
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });
});
