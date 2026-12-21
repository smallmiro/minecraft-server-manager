// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as jobHistory } from '../jobs/history/route';
import { GET as map } from '../[name]/map/web/[...path]/route';
import { GET as status, POST as push } from '../../backup/route';
import { GET as history } from '../../backup/history/route';
import { POST as restore } from '../../backup/restore/route';
import { GET as schedules } from '../../backup/schedules/route';

let admin = true;
vi.mock('next/headers', () => ({ headers: () => new Headers() }));
vi.mock('@/lib/auth-utils', () => {
  class AuthError extends Error { statusCode = 403; }
  const requireAuth = async () => ({ user: { email: 'operator@example.test', role: admin ? 'admin' : 'user' } });
  return { requireAuth, AuthError, requireAdmin: async () => {
    if (!admin) throw new AuthError('Not an admin');
    return requireAuth();
  } };
});

const service = 'http://mcctl-api:5001';
const upstream = vi.fn();
const job = { id: 'task-01', action: 'restore', world: 'alpha', backupId: 'alpha-20261201', confirm: true };
const post = (body: unknown) => new NextRequest('http://localhost/api/worlds/jobs', {
  method: 'POST', body: JSON.stringify(body),
});

describe('Kubernetes archive and map proxies', () => {
  beforeEach(() => {
    admin = true;
    vi.stubEnv('MCCTL_RUNTIME', 'kubernetes');
    vi.stubEnv('MCCTL_API_URL', service);
    vi.stubEnv('MCCTL_API_KEY', 'fixture-key');
    upstream.mockReset().mockImplementation(async () => Response.json({ success: true }));
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('keeps archive reads and static map files admin only', async () => {
    admin = false;
    const request = new NextRequest('http://localhost/');
    const results = await Promise.all([status(), history(request), schedules(),
      map(request, { params: Promise.resolve({ name: 'alpha', path: ['index.html'] }) })]);
    expect(results.map(response => response.status)).toEqual([403, 403, 403, 403]);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('requires and forwards explicit global stop and archive restore consent', async () => {
    expect((await push(post({}))).status).toBe(400);
    expect((await restore(post({ commitHash: job.backupId }))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    await push(post({ stop: true }));
    await restore(post({ commitHash: job.backupId, confirm: true }));
    expect(upstream).toHaveBeenCalledWith(service + '/api/backup/push',
      expect.objectContaining({ body: JSON.stringify({ stop: true }) }));
    expect(upstream).toHaveBeenCalledWith(service + '/api/backup/restore',
      expect.objectContaining({ body: JSON.stringify({ commitHash: job.backupId, confirm: true }) }));
  });

  it('forwards authorized job history and preserves polling status and identity', async () => {
    const jobs = await import('../jobs/route');
    upstream.mockResolvedValueOnce(Response.json({ jobs: [] }));
    expect(await (await jobHistory()).json()).toEqual({ jobs: [] });
    expect(upstream).toHaveBeenCalledWith(service + '/api/worlds/jobs/history', expect.anything());
    const result = { id: job.id, status: 'running' };
    upstream.mockResolvedValueOnce(Response.json(result, { status: 202 }));
    const response = await jobs.POST(post(job));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual(result);
    expect(upstream).toHaveBeenCalledWith(service + '/api/worlds/jobs', expect.objectContaining({
      redirect: 'error', method: 'POST', body: JSON.stringify(job),
      headers: expect.objectContaining({ 'X-API-Key': 'fixture-key', 'X-Role': 'admin' }),
    }));
  });

  it('does not let regular users read or submit jobs or Compose users call cluster APIs', async () => {
    const jobs = await import('../jobs/route');
    admin = false;
    expect((await jobHistory()).status).toBe(403);
    expect((await jobs.POST(post(job))).status).toBe(403);
    admin = true;
    vi.stubEnv('MCCTL_RUNTIME', 'docker-compose');
    expect((await jobs.POST(post(job))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('continues to serve a world named jobs on both runtimes', async () => {
    const jobs = await import('../jobs/route');
    const request = new NextRequest('http://localhost/api/worlds/jobs');
    await jobs.GET(request);
    expect(upstream).toHaveBeenCalledWith(service + '/api/worlds/jobs', expect.anything());
    vi.stubEnv('MCCTL_RUNTIME', 'docker-compose');
    await jobs.DELETE(request);
    expect(upstream).toHaveBeenCalledWith(service + '/api/worlds/jobs', expect.objectContaining({ method: 'DELETE' }));
  });

  it('blocks unconfirmed restores and returns upstream conflict details', async () => {
    const jobs = await import('../jobs/route');
    for (const invalid of [{ ...job, confirm: false }, { ...job, backupId: '' }]) {
      expect((await jobs.POST(post(invalid))).status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({ error: 'Conflict', message: 'Stop alpha' }, { status: 409 }));
    const response = await jobs.POST(post(job));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ message: 'Stop alpha' });
  });
});
