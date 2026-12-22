import { NextRequest, NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError, UserContext } from '@/adapters/McctlApiAdapter';
import { requireAuth, AuthError } from '@/lib/auth-utils';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

interface RouteParams {
  params: Promise<{ name: string; action: string }>;
}

type WorldAction = 'assign' | 'release';

const validActions: WorldAction[] = ['assign', 'release'];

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
 * POST /api/worlds/:name/:action
 * Proxy to mcctl-api: Execute world actions (assign, release)
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await requireAuth(await headers());
    // Server creation can also attach a retained claim by name.
    if (process.env.MCCTL_RUNTIME === 'kubernetes' && session.user.role !== 'admin') {
      return NextResponse.json(
        { error: 'Forbidden', message: 'Only administrators can change Kubernetes world assignments.' },
        { status: 403 }
      );
    }

    const { name, action } = await params;

    if (!validActions.includes(action as WorldAction)) {
      return NextResponse.json(
        { error: 'BadRequest', message: `Invalid action: ${action}` },
        { status: 400 }
      );
    }

    const client = createMcctlApiClient(getUserContext(session));

    switch (action) {
      case 'assign': {
        const body = await request.json();
        if (!body.serverName) {
          return NextResponse.json(
            { error: 'BadRequest', message: 'serverName is required' },
            { status: 400 }
          );
        }
        const data = await client.assignWorld(name, body.serverName);
        return NextResponse.json(data);
      }
      case 'release': {
        const { searchParams } = new URL(request.url);
        const force = searchParams.get('force') === 'true';
        const data = await client.releaseWorld(name, force);
        return NextResponse.json(data);
      }
      default:
        return NextResponse.json(
          { error: 'BadRequest', message: `Invalid action: ${action}` },
          { status: 400 }
        );
    }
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

    console.error('Failed to execute action:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to execute action' },
      { status: 500 }
    );
  }
}
