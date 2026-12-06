import { describe, it, expect, vi, beforeEach } from 'vitest';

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

import { GET as getStatus } from '../status/route';
import { POST as setup } from '../setup/route';
import { POST as start } from '../start/route';
import { POST as stop } from '../stop/route';
import { requireAuth, requireAdmin, AuthError } from '@/lib/auth-utils';
import { McctlApiError } from '@/adapters/McctlApiAdapter';

const admin = { user: { name: '오준환', email: 'a@b.c', role: 'admin' } };
const jsonReq = (body: unknown) =>
  new Request('http://x/api/tailscale/setup', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuth).mockResolvedValue(admin as never);
  vi.mocked(requireAdmin).mockResolvedValue(admin as never);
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
