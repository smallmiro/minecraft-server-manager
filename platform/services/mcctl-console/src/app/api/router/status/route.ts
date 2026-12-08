import { NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError, UserContext } from '@/adapters/McctlApiAdapter';
import { getServerSession } from '@/lib/auth';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

/**
 * Extract user context from session for API forwarding
 */
function getUserContext(session: { user: { name?: string | null; email: string; role?: string | null } }): UserContext {
  return {
    username: apiUserHeader(session.user),
    role: session.user.role || 'user',
  };
}

/**
 * GET /api/router/status
 * Proxy to mcctl-api: Get router status with routes table
 */
export async function GET() {
  try {
    const session = await getServerSession(await headers());

    if (!session) {
      return NextResponse.json(
        { error: 'Unauthorized', message: 'Authentication required' },
        { status: 401 }
      );
    }

    const client = createMcctlApiClient(getUserContext(session));
    const data = await client.getRouterStatus();

    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof McctlApiError) {
      return NextResponse.json(
        { error: error.error, message: error.message },
        { status: error.statusCode }
      );
    }

    console.error('Failed to fetch router status:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to fetch router status' },
      { status: 500 }
    );
  }
}
