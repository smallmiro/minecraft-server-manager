import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as render } from './map/render/route';
import { GET as serveMap } from './map/web/[...path]/route';
import { POST as analyze } from './stats/analyze/route';

const { requireAuth, AuthError } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  AuthError: class extends Error {
    readonly statusCode = 401;
  },
}));

vi.mock('@/lib/auth-utils', () => ({ requireAuth, AuthError }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ cookie: 'session=test' }) }));

const world = 'test world';
const worldPath = `/api/worlds/${encodeURIComponent(world)}`;
const routes = [
  {
    title: 'map render',
    path: '/map/render?follow=true',
    method: 'POST',
    fetchBody: '{"force":false}',
    contentType: 'text/event-stream',
    handle: (request: NextRequest) => render(request, { params: Promise.resolve({ name: world }) }),
  },
  {
    title: 'world analysis',
    path: '/stats/analyze?follow=true',
    method: 'POST',
    fetchBody: '{}',
    contentType: 'text/event-stream',
    handle: (request: NextRequest) => analyze(request, { params: Promise.resolve({ name: world }) }),
  },
  {
    title: 'map assets',
    path: '/map/web/maps/index.html',
    method: 'GET',
    contentType: 'text/html',
    handle: (request: NextRequest) => serveMap(request, {
      params: Promise.resolve({ name: world, path: ['maps', 'index.html'] }),
    }),
  },
];

describe.each(routes)('$title API proxy', (route) => {
  const fetchUpstream = vi.fn<typeof fetch>();
  const user = { name: 'Test Admin', email: 'test@example.test', role: 'admin' };

  function request() {
    return new NextRequest(`http://localhost:5000${worldPath}${route.path}`, {
      method: route.method,
      ...(route.method === 'POST' && { body: '{"force":false}' }),
    });
  }

  beforeEach(() => {
    vi.stubEnv('MCCTL_API_URL', 'http://127.0.0.1:5001');
    vi.stubEnv('MCCTL_API_KEY', '');
    requireAuth.mockReset().mockResolvedValue({ user });
    fetchUpstream.mockReset().mockImplementation(async () => new Response('upstream response', {
      headers: { 'Content-Type': route.contentType },
    }));
    vi.stubGlobal('fetch', fetchUpstream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('preserves session identity and returns the upstream response over keyless loopback', async () => {
    const response = await route.handle(request());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(route.contentType);
    expect(await response.text()).toBe('upstream response');
    expect(fetchUpstream).toHaveBeenCalledOnce();
    const [url, options] = fetchUpstream.mock.calls[0];
    expect(url).toBe(`http://127.0.0.1:5001${worldPath}${route.path}`);
    expect(options?.redirect).toBe('error');
    expect(options?.body).toBe(route.fetchBody);
    if (route.method === 'POST') expect(options?.method).toBe('POST');
    const headers = new Headers(options?.headers);
    expect(headers.get('x-user')).toBe(user.name);
    expect(headers.get('x-role')).toBe(user.role);
    expect(headers.has('x-api-key')).toBe(false);
  });

  it('preserves authentication for a keyed remote API', async () => {
    vi.stubEnv('MCCTL_API_URL', 'https://api.example.test');
    vi.stubEnv('MCCTL_API_KEY', 'test-key');

    expect((await route.handle(request())).status).toBe(200);
    expect(fetchUpstream).toHaveBeenCalledOnce();
    const [url, options] = fetchUpstream.mock.calls[0];
    expect(url).toBe(`https://api.example.test${worldPath}${route.path}`);
    expect(new Headers(options?.headers).get('x-api-key')).toBe('test-key');
  });

  it('rejects non-loopback targets without an API key', async () => {
    vi.stubEnv('MCCTL_API_URL', 'https://localhost.example.test');

    expect((await route.handle(request())).status).toBe(500);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it('rejects a missing session before the upstream request', async () => {
    requireAuth.mockRejectedValue(new AuthError('Session required'));

    expect((await route.handle(request())).status).toBe(401);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });
});
