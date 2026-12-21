import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, requireAdmin } from '@/lib/auth-utils';

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@/lib/auth-utils', () => ({
  AuthError: class AuthError extends Error {
    constructor(message: string, readonly statusCode: number) {
      super(message);
    }
  },
  requireAdmin: vi.fn(),
}));

const CONSOLE = '@minecraft-docker/mcctl-console';
const API = '@minecraft-docker/mcctl-api';
const SHARED = '@minecraft-docker/shared';

describe('GET /api/software-updates', () => {
  let root: string;

  function install(name: string, version: string, legacy = false) {
    const path = join(root, ...(legacy ? [] : ['.services']), 'node_modules', name, 'package.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ name, version }));
  }

  async function route() {
    return (await import('./route')).GET;
  }

  beforeEach(() => {
    vi.resetModules();
    vi.mocked(requireAdmin).mockResolvedValue({ user: { role: 'admin' } } as never);
    root = mkdtempSync(join(tmpdir(), 'mcctl-update-status-'));
    vi.stubEnv('MCCTL_ROOT', root);
    vi.stubEnv('PATH', join(root, 'bin'));
    install(CONSOLE, '3.4.0');
    install(API, '3.5.0', true);
    install(SHARED, '3.4.0');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('does not check host software in Kubernetes mode', async () => {
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const get = await route();
    const response = await get();
    expect(response.status).toBe(501);
    expect(await response.json()).toMatchObject({ error: 'UnsupportedCapability', capability: 'hostServices' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses npm and each installed version, shares concurrent requests, and tolerates a partial failure', async () => {
    const fetchNpm = vi.fn(async (url: string) => {
      const name = decodeURIComponent(new URL(url).pathname.split('/').slice(1, -1).join('/'));
      if (name === API) return Response.json({ version: '3.4.1' });
      if (name === SHARED) return new Response(null, { status: 503 });
      return Response.json({ version: '3.4.1' });
    });
    vi.stubGlobal('fetch', fetchNpm);
    const get = await route();
    const [a, b] = await Promise.all([get(), get()]);
    expect(a.headers.get('cache-control')).toBe('no-store');
    expect(await b.json()).toMatchObject({
      packages: [
        { name: '@minecraft-docker/mcctl', status: 'unknown_version' },
        { name: API, installedVersion: '3.5.0', latestVersion: '3.4.1', status: 'up_to_date' },
        { name: CONSOLE, installedVersion: '3.4.0', latestVersion: '3.4.1', status: 'update_available' },
        { name: SHARED, installedVersion: '3.4.0', latestVersion: null, status: 'unavailable' },
      ],
    });
    expect(fetchNpm).toHaveBeenCalledTimes(3);
    await get();
    expect(fetchNpm).toHaveBeenCalledTimes(3);
  });

  it('shows a timestamped last-known version when its cache expires and the registry times out', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const fetchNpm = vi.fn().mockImplementation(async () => Response.json({ version: '3.4.2' }));
    vi.stubGlobal('fetch', fetchNpm);
    const get = await route();
    await get();
    now.mockReturnValue(1_800_003_601_000);
    fetchNpm.mockRejectedValue(new DOMException('Timed out', 'TimeoutError'));

    const result = await (await get()).json();
    expect(result.packages).toContainEqual(expect.objectContaining({
      name: CONSOLE, latestVersion: '3.4.2', status: 'unavailable',
      checkedAt: new Date(1_800_000_000_000).toISOString(), stale: true,
    }));
    expect(fetchNpm).toHaveBeenCalledTimes(6);
    await get();
    expect(fetchNpm).toHaveBeenCalledTimes(6);
  });

  it('rejects a regular user before looking up package metadata', async () => {
    vi.mocked(requireAdmin).mockRejectedValueOnce(new AuthError('Forbidden', 403));
    const fetchNpm = vi.fn();
    vi.stubGlobal('fetch', fetchNpm);
    const get = await route();
    expect((await get()).status).toBe(403);
    expect(fetchNpm).not.toHaveBeenCalled();
  });
});
