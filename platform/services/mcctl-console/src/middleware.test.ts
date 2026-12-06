import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:5000${path}`, cookie ? { headers: { cookie } } : undefined);

describe('middleware session cookie', () => {
  it.each(['better-auth.session_token', '__Secure-better-auth.session_token'])(
    'allows protected page with %s',
    async (name) => {
      const res = await middleware(req('/dashboard', `${name}=abc.def`));
      expect(res.headers.get('location')).toBeNull();
    }
  );

  it('redirects to /login without session cookie', async () => {
    const res = await middleware(req('/dashboard'));
    expect(res.headers.get('location')).toContain('/login?from=%2Fdashboard');
  });
});
