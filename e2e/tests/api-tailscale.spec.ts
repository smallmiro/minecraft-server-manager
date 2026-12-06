import { test, expect } from '@playwright/test';
import { E2E_API_URL } from '../env';

/**
 * Tailscale API (#902). Read-only: the admin-less POSTs are rejected before
 * anything runs, so these specs never touch the sidecar or the platform files.
 * - E2E_API_KEY  optional X-API-Key when the API runs with AUTH_MODE=api-key
 */
const API = `${E2E_API_URL}/api/tailscale`;
const base: Record<string, string> = process.env.E2E_API_KEY ? { 'x-api-key': process.env.E2E_API_KEY } : {};

test.describe('Tailscale API', () => {
  test.describe('GET /api/tailscale/status', () => {
    test('returns the agent status and .env state, never the key', async ({ request }) => {
      const response = await request.get(`${API}/status`, { headers: base });
      // 503 when the container runtime cannot be asked: still a defined answer
      expect([200, 503]).toContain(response.status());
      if (response.status() !== 200) return;

      const body = await response.json();
      expect(typeof body.configured).toBe('boolean');
      expect(body).toHaveProperty('hostname');
      expect(body).toHaveProperty('consoleUrl');
      expect(body.agent).toHaveProperty('containerStatus');
      expect(typeof body.agent.online).toBe('boolean');
      expect(typeof body.agent.serveConfigured).toBe('boolean');
      expect(JSON.stringify(body)).not.toMatch(/tskey-/);
    });
  });

  test.describe('POST without the admin role', () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['no X-Role', {}],
      ['X-Role user', { 'x-role': 'user' }],
      ['unknown X-Role', { 'x-role': 'operator' }],
    ];
    for (const path of ['setup', 'start', 'stop']) {
      for (const [name, headers] of cases) {
        test(`${path} is 403 with ${name}`, async ({ request }) => {
          const response = await request.post(`${API}/${path}`, {
            headers: { ...base, ...headers },
            data: path === 'setup' ? { authKey: 'tskey-auth-e2e-not-real' } : {},
          });
          expect(response.status()).toBe(403);
          const body = await response.json();
          expect(body.error).toBe('Forbidden');
          expect(body.message).toBeTruthy();
        });
      }
    }
  });
});
