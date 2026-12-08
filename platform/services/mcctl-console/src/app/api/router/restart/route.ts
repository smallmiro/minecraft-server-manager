import { NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError, UserContext } from '@/adapters/McctlApiAdapter';
import { requireAdmin, AuthError } from '@/lib/auth-utils';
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
 * POST /api/router/restart
 * Proxy to mcctl-api: Restart mc-router (admin only)
 */
export async function POST() {
  try {
    // Admin only: restarting mc-router drops every player on every server
    const session = await requireAdmin(await headers());

    const client = createMcctlApiClient(getUserContext(session));
    const data = await client.restartRouter();

    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: 'Unauthorized', message: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json(
        { error: error.error, message: error.message },
        { status: error.statusCode }
      );
    }

    console.error('Failed to restart mc-router:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to restart mc-router' },
      { status: 500 }
    );
  }
}
