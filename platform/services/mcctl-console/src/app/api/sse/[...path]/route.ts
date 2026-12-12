/**
 * SSE Proxy Route
 * BFF layer for the mcctl-api stream endpoints the console hooks open (GET only).
 */

import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { EXISTING_SERVER_NAME_PATTERN } from '@minecraft-docker/shared/naming';
import { requireAuth, requireServerPermission, AuthError } from '@/lib/auth-utils';
import { apiUserHeader } from '@/lib/api-user-header';
import { linkAbort, createProxyStream, CLIENT_CLOSED_STATUS } from '@/lib/sse-proxy';

export const dynamic = 'force-dynamic';

/** Stream endpoints the console hooks open, as mcctl-api paths under /api/. */
const STREAMS = new Set(['router/status/stream', 'router/logs/stream', 'servers-status']);
/** Per-server streams: servers/<name>/<stream>. */
const SERVER_STREAMS = new Set(['logs', 'status']);

interface StreamTarget {
  path: string;
  /** Set for per-server streams. */
  server?: string;
}

/**
 * Map the catch-all segments to an allowed mcctl-api stream, or null.
 * Segments are compared one by one, so a segment carrying a '/' never matches.
 */
function resolveStream(path: string[]): StreamTarget | null {
  if (path.some((segment) => segment.includes('/'))) return null;
  const joined = path.join('/');
  if (STREAMS.has(joined)) return { path: joined };

  const [root, server, stream] = path;
  if (
    path.length === 3 &&
    root === 'servers' &&
    SERVER_STREAMS.has(stream) &&
    EXISTING_SERVER_NAME_PATTERN.test(server)
  ) {
    return { path: joined, server };
  }
  return null;
}

/**
 * Build the mcctl-api URL: keep the client's query string (tail, interval, ...)
 * and always force follow=true.
 */
function buildTargetUrl(request: NextRequest, path: string): string {
  const apiUrl = process.env.MCCTL_API_URL || 'http://localhost:5001';
  const target = new URL(`${apiUrl}/api/${path}`);
  request.nextUrl.searchParams.forEach((value, key) => {
    if (key !== 'follow') target.searchParams.append(key, value);
  });
  target.searchParams.set('follow', 'true');
  return target.toString();
}

function authErrorResponse(error: unknown): Response | null {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: 'Unauthorized', message: error.message }, { status: error.statusCode });
  }
  return null;
}

/**
 * GET /api/sse/[...path]
 * Proxy SSE requests to mcctl-api
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { path: string[] } }
) {
  const stream = resolveStream(params.path);
  if (!stream) {
    return NextResponse.json({ error: 'NotFound', message: 'Unknown stream' }, { status: 404 });
  }

  // Router logs contain player names and IPs: never stream without a session.
  // Per-server streams need the same view permission as GET /api/servers/:name.
  let session: Awaited<ReturnType<typeof requireAuth>>;
  try {
    const requestHeaders = await headers();
    session = stream.server
      ? await requireServerPermission(requestHeaders, stream.server, 'view')
      : await requireAuth(requestHeaders);
  } catch (error) {
    const authResponse = authErrorResponse(error);
    if (authResponse) return authResponse;
    throw error;
  }

  const targetUrl = buildTargetUrl(request, stream.path);

  // Internal mode uses the API's loopback allowlist instead of an API key.
  const apiKey = process.env.MCCTL_API_KEY;
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(targetUrl).hostname);
  if (!apiKey && !local) {
    return new Response('API key not configured', { status: 500 });
  }

  const upstream = linkAbort(request);

  try {
    // Fetch SSE stream from mcctl-api
    const response = await fetch(targetUrl, {
      redirect: apiKey ? 'follow' : 'error',
      headers: {
        ...(apiKey && { 'X-API-Key': apiKey }),
        'X-User': apiUserHeader(session.user),
        'X-Role': session.user.role || 'user',
      },
      signal: upstream.signal,
    });

    if (!response.ok) {
      return new Response(
        `Failed to connect to SSE endpoint: ${response.statusText}`,
        { status: response.status }
      );
    }

    // Check if response is SSE
    const contentType = response.headers.get('content-type');
    if (!contentType?.includes('text/event-stream')) {
      return new Response('Invalid SSE response', { status: 500 });
    }

    return new Response(createProxyStream(response, upstream), {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no', // Disable nginx buffering
      },
    });
  } catch (error) {
    // Client left before mcctl-api answered: not a failure
    if (upstream.signal.aborted) return new Response(null, { status: CLIENT_CLOSED_STATUS });
    console.error('SSE proxy error:', error);
    return new Response('Failed to connect to SSE endpoint', { status: 500 });
  }
}
