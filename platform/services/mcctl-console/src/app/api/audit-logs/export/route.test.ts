import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

vi.mock('@/lib/auth', () => ({
  getServerSession: async () => ({ user: { name: 'alice', role: 'admin' } }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));

describe('audit export', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['json', 'csv'])('downloads player connection events across API-sized pages (%s)', async (format) => {
    const logs = Array.from({ length: 201 }, (_, index) => ({
      id: 'log-' + index,
      timestamp: '2026-12-18T08:10:00.000Z',
      action: 'player.leave',
      actor: 'player:Steve',
      targetType: 'server',
      targetName: 'survival',
      status: 'success',
      details: { player: 'Steve', cause: 'disconnect' },
      errorMessage: null,
    }));
    const api = vi.fn(async (url: string) => {
      const query = new URL(url).searchParams;
      const pageSize = Number(query.get('limit'));
      const offset = Number(query.get('offset'));
      if (pageSize > 200 || query.get('actor') !== 'player:Steve' || query.get('action') !== 'player.leave') {
        return Response.json({ error: 'Bad Request' }, { status: 400 });
      }
      return Response.json({ logs: logs.slice(offset, offset + pageSize), total: logs.length, filters: {} });
    });
    vi.stubGlobal('fetch', api);

    const response = await GET(new NextRequest(
      'http://localhost/api/audit-logs/export?format=' + format + '&actor=player%3ASteve&action=player.leave'
    ));

    expect(response.status).toBe(200);
    expect(api).toHaveBeenCalledTimes(2);
    if (format === 'json') {
      expect(await response.json()).toMatchObject({ total: 201, logs });
    } else {
      const csv = await response.text();
      expect(csv.split('\n')).toHaveLength(202);
      expect(csv).toContain('log-200,2026-12-18T08:10:00.000Z,player.leave,player:Steve,server,survival,success');
      expect(csv).toContain('""cause"":""disconnect""');
    }
  });
});
