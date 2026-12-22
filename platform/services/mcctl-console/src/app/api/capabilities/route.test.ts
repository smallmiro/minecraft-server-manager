// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { requireAuth, AuthError } from '@/lib/auth-utils';
import { createMcctlApiClient } from '@/adapters/McctlApiAdapter';

vi.mock('next/headers', () => ({ headers: () => new Headers() }));
vi.mock('@/lib/auth-utils', () => ({
  requireAuth: vi.fn(async () => ({ user: { email: 'test@example.test', role: 'admin' } })),
  AuthError: class extends Error { statusCode = 401; },
}));

describe('authenticated capability proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses the same internal Service and API key for discovery and server actions', async () => {
    const origin = 'http://mcctl-api.custom-control:5001';
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_API_URL', origin + '/');
    vi.stubEnv('MCCTL_API_KEY', 'fixture-key');
    const data = { runtime: 'kubernetes', features: { servers: true }, connections: {} };
    const fetch = vi.fn(async () => Response.json(data));
    vi.stubGlobal('fetch', fetch);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(data);
    await createMcctlApiClient().startServer('alpha');
    for (const path of ['/api/capabilities', '/api/servers/alpha/start']) {
      expect(fetch).toHaveBeenCalledWith(origin + path, expect.objectContaining({
        headers: expect.objectContaining({ 'X-API-Key': 'fixture-key' }),
      }));
    }
  });

  it.each(['', 'http://localhost:5001', 'http://127.0.0.1:5001', 'file:///tmp/api'])(
    'never falls back to the console host for %s', async url => {
      vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
      vi.stubEnv('MCCTL_API_URL', url);
      vi.stubEnv('MCCTL_API_KEY', 'fixture-key');
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      expect((await GET()).status).toBe(503);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('authenticates the browser before contacting the API', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.mocked(requireAuth).mockRejectedValueOnce(new AuthError('Sign in'));
    expect((await GET()).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
});
