/**
 * #915: fetch rejects header values outside Latin-1, so a raw display name such
 * as '오준환' in X-User made BFF requests throw and return 500. Every route must
 * send apiUserHeader(session.user): the name when it is printable ASCII, else
 * the email. One route per pattern: McctlApiAdapter user context, inline fetch
 * header, and a local `username` variable.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ cookie: 'session=test' })),
}));

vi.mock('@/lib/auth', () => ({ getServerSession: vi.fn() }));

vi.mock('@/lib/auth-utils', () => {
  class AuthError extends Error {
    statusCode: number;
    constructor(message: string, statusCode = 401) {
      super(message);
      this.statusCode = statusCode;
    }
  }
  return {
    requireAuth: vi.fn(),
    requireAdmin: vi.fn(),
    requireServerPermission: vi.fn(),
    AuthError,
  };
});

import { POST as restartRouter } from '../router/restart/route';
import { GET as auditStats } from '../audit-logs/stats/route';
import { GET as downloadFile } from '../servers/[name]/files/download/route';
import { getServerSession } from '@/lib/auth';
import { requireAdmin, requireServerPermission } from '@/lib/auth-utils';

const sessionFor = (name: string) => ({
  user: { id: 'u1', name, email: 'user@example.com', role: 'admin' },
  session: { id: 's1', token: 't' },
});

const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  // new Headers() throws "Cannot convert argument to a ByteString" on non-Latin-1, like undici
  new Headers(init?.headers);
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});

const sentXUser = () => new Headers(fetchMock.mock.calls[0][1]?.headers).get('X-User');

const routes: Array<[string, () => Promise<Response>]> = [
  ['adapter user context (router/restart)', () => restartRouter()],
  ['inline fetch header (audit-logs/stats)', () => auditStats()],
  [
    'local username variable (files/download)',
    () =>
      downloadFile(
        new NextRequest('http://localhost/api/servers/s1/files/download?path=/a.txt'),
        { params: Promise.resolve({ name: 's1' }) }
      ),
  ],
];

describe('X-User header from the session user (#915)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const useSession = (name: string) => {
    const session = sessionFor(name);
    vi.mocked(getServerSession).mockResolvedValue(session as any);
    vi.mocked(requireAdmin).mockResolvedValue(session as any);
    vi.mocked(requireServerPermission).mockResolvedValue(session as any);
  };

  it.each(routes)('%s: a non-ASCII name sends the email', async (_label, call) => {
    useSession('오준환');

    const response = await call();

    expect(response.status).toBe(200);
    expect(sentXUser()).toBe('user@example.com');
  });

  it.each(routes)('%s: an ASCII name is sent as-is', async (_label, call) => {
    useSession('Test User');

    const response = await call();

    expect(response.status).toBe(200);
    expect(sentXUser()).toBe('Test User');
  });
});
