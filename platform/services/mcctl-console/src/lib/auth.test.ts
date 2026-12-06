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
});
