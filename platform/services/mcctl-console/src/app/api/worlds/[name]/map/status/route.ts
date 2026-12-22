import { NextRequest, NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError, UserContext } from '@/adapters/McctlApiAdapter';
import { requireAuth, requireAdmin, AuthError } from '@/lib/auth-utils';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

interface RouteParams {
  params: Promise<{ name: string }>;
}

function getUserContext(session: { user: { name?: string | null; email: string; role?: string | null } }): UserContext {
  return {
    username: apiUserHeader(session.user),
    role: session.user.role || 'user',
  };
}

/**
 * GET /api/worlds/:name/map/status
 * Proxy to mcctl-api: whether a BlueMap web map exists and its dimensions (#529)
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await (process.env.MCCTL_RUNTIME === 'kubernetes' ? requireAdmin : requireAuth)(await headers());
    const { name } = await params;
    const client = createMcctlApiClient(getUserContext(session));
    const data = await client.getWorldMapStatus(name);
    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: 'Unauthorized', message: error.message }, { status: error.statusCode });
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json({ error: error.error, message: error.message }, { status: error.statusCode });
    }
    console.error('Failed to fetch map status:', error);
    return NextResponse.json({ error: 'InternalServerError', message: 'Failed to fetch map status' }, { status: 500 });
  }
}
