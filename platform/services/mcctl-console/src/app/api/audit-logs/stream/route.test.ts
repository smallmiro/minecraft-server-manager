import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const { getServerSessionMock } = vi.hoisted(() => ({ getServerSessionMock: vi.fn() }));

vi.mock('@/lib/auth', () => ({ getServerSession: getServerSessionMock }));
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ cookie: 'session=abc' })),
}));

const URL_ = 'http://localhost:5000/api/audit-logs/stream';
const fetchMock = () => global.fetch as ReturnType<typeof vi.fn>;

function sseResponse(reader: unknown) {
  return {
    ok: true,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: { getReader: () => reader },
  };
}

describe('GET /api/audit-logs/stream', () => {
  const originalEnv = process.env;
  const session = { user: { id: 'u1', name: 'alice', email: 'alice@example.com', role: 'admin' } };

  beforeEach(() => {
    process.env = { ...originalEnv, MCCTL_API_URL: 'http://localhost:5001', MCCTL_API_KEY: 'k' };
    global.fetch = vi.fn();
    getServerSessionMock.mockReset();
    getServerSessionMock.mockResolvedValue(session);
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('returns 401 without a session and never contacts mcctl-api', async () => {
    getServerSessionMock.mockResolvedValue(null);
    const response = await GET(new NextRequest(URL_));
    expect(response.status).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('aborts the upstream fetch when the client request is aborted', async () => {
    const reader = { read: vi.fn(() => new Promise(() => {})), cancel: vi.fn() };
    fetchMock().mockResolvedValue(sseResponse(reader));

    const abort = new AbortController();
    await GET(new NextRequest(URL_, { signal: abort.signal }));

    const signal = fetchMock().mock.calls[0][1].signal as AbortSignal;
    expect(signal).toBeDefined();
    expect(signal.aborted).toBe(false);
    abort.abort();
    expect(signal.aborted).toBe(true);
  });

  it('cancelling the response cancels the reader, aborts the fetch and a later chunk logs nothing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release!: (r: { done: boolean; value?: Uint8Array }) => void;
    const reader = {
      read: vi.fn(() => new Promise((resolve) => (release = resolve))),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    fetchMock().mockResolvedValue(sseResponse(reader));

    const response = await GET(new NextRequest(URL_));
    const signal = fetchMock().mock.calls[0][1].signal as AbortSignal;

    await response.body!.cancel();
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);

    release({ done: false, value: new TextEncoder().encode(': heartbeat\n\n') });
    await new Promise((r) => setTimeout(r, 0));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('forwards the upstream bytes as-is', async () => {
    const bytes = new Uint8Array([0xe2, 0x82]); // split multi-byte char must not be re-decoded
    const reader = {
      read: vi.fn().mockResolvedValueOnce({ done: false, value: bytes }).mockResolvedValueOnce({ done: true }),
      cancel: vi.fn(),
    };
    fetchMock().mockResolvedValue(sseResponse(reader));

    const response = await GET(new NextRequest(URL_));
    const got = await response.body!.getReader().read();

    expect(Array.from(got.value!)).toEqual([0xe2, 0x82]);
  });

  it('keeps the auth headers sent to mcctl-api', async () => {
    fetchMock().mockResolvedValue({ ok: false, status: 502, statusText: 'x' });
    await GET(new NextRequest(URL_));
    const init = fetchMock().mock.calls[0][1];
    expect(init.headers['X-API-Key']).toBe('k');
    expect(init.headers['X-Role']).toBe('admin');
    expect(init.headers['X-User']).toBeTruthy();
  });

  it('logs nothing when the client aborts while mcctl-api has not answered yet', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const abort = new AbortController();
    fetchMock().mockImplementation(() => {
      abort.abort();
      return Promise.reject(new DOMException('This operation was aborted', 'AbortError'));
    });

    await GET(new NextRequest(URL_, { signal: abort.signal }));

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('still logs a real fetch failure and returns 500', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock().mockRejectedValue(new TypeError('fetch failed'));

    const response = await GET(new NextRequest(URL_));

    expect(response.status).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
  });
});
