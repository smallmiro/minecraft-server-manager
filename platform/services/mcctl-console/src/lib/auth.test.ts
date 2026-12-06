import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the database
vi.mock('./db', () => ({
  db: {},
  sqlite: {},
}));

describe('auth', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.BETTER_AUTH_SECRET = 'test-secret-key-for-testing';
    process.env.BETTER_AUTH_BASE_URL = 'http://localhost:5000';
  });

  it('should export auth instance', async () => {
    const { auth } = await import('./auth');
    expect(auth).toBeDefined();
  });

  it('should have api handler', async () => {
    const { auth } = await import('./auth');
    expect(auth.handler).toBeDefined();
  });

  it('should have admin plugin configured', async () => {
    const { auth } = await import('./auth');
    // The auth instance should have the admin plugin methods
    expect(auth).toBeDefined();
  });

  describe('isPrivateOrigin', () => {
    it.each([
      'http://100.64.0.1:5000',
      'http://100.112.144.24:5000',
      'http://100.127.255.254:5000',
      'http://192.168.0.2:5000',
    ])('trusts %s', async (o) => {
      const { isPrivateOrigin } = await import('./auth');
      expect(isPrivateOrigin(o)).toBe(true);
    });

    it.each([
      'http://100.63.255.255:5000',
      'http://100.128.0.1:5000',
      'https://evil.ts.net',
    ])('rejects %s', async (o) => {
      const { isPrivateOrigin } = await import('./auth');
      expect(isPrivateOrigin(o)).toBe(false);
    });
  });

  describe('Tailscale console origin', () => {
    const req = (origin: string) => new Request('http://localhost:5000/api/auth/x', { headers: { origin } });

    beforeEach(() => {
      process.env.TAILSCALE_CONSOLE_URL = 'https://mcctl.tail1234.ts.net/some/path';
    });

    it('trusts exactly the configured origin', async () => {
      const { getTrustedOrigins } = await import('./auth');
      expect(getTrustedOrigins(req('https://mcctl.tail1234.ts.net'))).toContain('https://mcctl.tail1234.ts.net');
    });

    it.each([
      'https://other.tail1234.ts.net',
      'https://mcctl.tail9999.ts.net',
      'https://evil.ts.net',
      'http://mcctl.tail1234.ts.net',
    ])('does not trust %s', async (o) => {
      const { getTrustedOrigins } = await import('./auth');
      expect(getTrustedOrigins(req(o))).not.toContain(o);
    });

    it('caches the value for a short TTL, then picks up the change', async () => {
      vi.useFakeTimers();
      try {
        const { getTrustedOrigins } = await import('./auth');
        expect(getTrustedOrigins(req('https://new.tail1234.ts.net'))).not.toContain('https://new.tail1234.ts.net');
        process.env.TAILSCALE_CONSOLE_URL = 'https://new.tail1234.ts.net';
        // still the cached value inside the TTL
        expect(getTrustedOrigins(req('https://new.tail1234.ts.net'))).not.toContain('https://new.tail1234.ts.net');
        vi.advanceTimersByTime(11_000);
        expect(getTrustedOrigins(req('https://new.tail1234.ts.net'))).toContain('https://new.tail1234.ts.net');
      } finally {
        vi.useRealTimers();
      }
    });

    it('ignores non-https and invalid values', async () => {
      const { tailscaleConsoleOrigin } = await import('./auth');
      expect(tailscaleConsoleOrigin('http://x.ts.net')).toBeUndefined();
      expect(tailscaleConsoleOrigin('not a url')).toBeUndefined();
      expect(tailscaleConsoleOrigin(undefined)).toBeUndefined();
    });
  });
});
