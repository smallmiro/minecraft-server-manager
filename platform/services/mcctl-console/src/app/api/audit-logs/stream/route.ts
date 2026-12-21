import { managementApiUrl } from '@/lib/management-api';
import { NextRequest } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';
import { linkAbort, createProxyStream, CLIENT_CLOSED_STATUS } from '@/lib/sse-proxy';

export const dynamic = 'force-dynamic';

/**
 * GET /api/audit-logs/stream
 * Proxy to mcctl-api: SSE stream for real-time audit log updates
 */
export async function GET(request: NextRequest) {
  const upstream = linkAbort(request);
  try {
    const session = await getServerSession(await headers());

    if (!session) {
      return new Response('Unauthorized', { status: 401 });
    }

    const apiUrl = managementApiUrl();
    const apiKey = process.env.MCCTL_API_KEY || '';

    // Connect to mcctl-api SSE endpoint
    const response = await fetch(`${apiUrl}/api/audit-logs/stream`, {
      headers: {
        'X-API-Key': apiKey,
        'X-User': apiUserHeader(session.user),
        'X-Role': session.user.role || 'user',
        'Accept': 'text/event-stream',
      },
      signal: upstream.signal,
    });

    if (!response.ok) {
      return new Response(
        `Failed to connect to audit log stream: ${response.statusText}`,
        { status: response.status }
      );
    }

    return new Response(createProxyStream(response, upstream), {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    // Client left before mcctl-api answered: not a failure
    if (upstream.signal.aborted) return new Response(null, { status: CLIENT_CLOSED_STATUS });
    console.error('Audit log SSE proxy error:', error);
    return new Response('Failed to connect to audit log stream', { status: 500 });
  }
}
