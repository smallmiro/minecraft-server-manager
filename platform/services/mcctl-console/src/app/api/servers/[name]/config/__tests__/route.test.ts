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
  return { requireServerPermission: vi.fn(), AuthError };
});

const mockGet = vi.fn();
const mockUpdate = vi.fn();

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
  return {
    createMcctlApiClient: vi.fn(() => ({ getServerConfig: mockGet, updateServerConfig: mockUpdate })),
    McctlApiError,
  };
});

import { GET, PATCH } from '../route';
import { requireServerPermission } from '@/lib/auth-utils';
import { McctlApiError } from '@/adapters/McctlApiAdapter';

const session = { user: { name: 'u', email: 'u@x.com', role: 'admin' } };
const params = { params: Promise.resolve({ name: 'survival' }) };
const patchReq = (body: unknown) =>
  ({ json: async () => body }) as any;

describe('/api/servers/:name/config', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireServerPermission).mockResolvedValue(session as any);
  });

  it('GET passes proxyProtocol fields through', async () => {
    const data = { config: { pvp: true }, proxyProtocol: false, proxyProtocolSupported: true };
    mockGet.mockResolvedValue(data);
    const res = await GET({} as any, params);
    expect(await res.json()).toEqual(data);
  });

  it('PATCH forwards proxyProtocol and returns recreateRequired/message', async () => {
    const data = {
      success: true, config: {}, restartRequired: false, changedFields: ['proxyProtocol'],
      recreateRequired: true, proxyProtocol: true, message: 'recreate it',
    };
    mockUpdate.mockResolvedValue(data);
    const res = await PATCH(patchReq({ proxyProtocol: true }), params);
    expect(mockUpdate).toHaveBeenCalledWith('survival', { proxyProtocol: true });
    expect(await res.json()).toEqual(data);
  });

  it('PATCH passes error status and message through', async () => {
    mockUpdate.mockRejectedValue(new McctlApiError(409, 'Conflict', 'run mcctl upgrade'));
    const res = await PATCH(patchReq({ proxyProtocol: true }), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Conflict', message: 'run mcctl upgrade' });
  });
});
