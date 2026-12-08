/**
 * Whitelist API Route
 * GET/POST/DELETE /api/players/whitelist
 * Uses dedicated mcctl-api whitelist endpoints (supports offline servers)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError, UserContext } from '@/adapters/McctlApiAdapter';
import { requireServerPermission, AuthError } from '@/lib/auth-utils';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

function getUserContext(session: { user: { name?: string | null; email: string; role?: string | null } }): UserContext {
  return {
    username: apiUserHeader(session.user),
    role: session.user.role || 'user',
  };
}

/**
 * GET /api/players/whitelist?server=<name>
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const server = searchParams.get('server');

    if (!server) {
      return NextResponse.json(
        { error: 'BadRequest', message: 'Server name is required' },
        { status: 400 }
      );
    }

    const session = await requireServerPermission(await headers(), server, 'view');
    const client = createMcctlApiClient(getUserContext(session));

    const result = await client.getWhitelist(server);

    // API now returns players with UUID, pass through directly
    return NextResponse.json({ players: result.players, source: result.source });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: 'Forbidden', message: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json(
        { error: error.error, message: error.message },
        { status: error.statusCode }
      );
    }

    console.error('Failed to fetch whitelist:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to fetch whitelist' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/players/whitelist
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { player, server } = body;

    if (!player || !server) {
      return NextResponse.json(
        { error: 'BadRequest', message: 'Player and server are required' },
        { status: 400 }
      );
    }

    const session = await requireServerPermission(await headers(), server, 'manage');
    const client = createMcctlApiClient(getUserContext(session));

    const result = await client.addToWhitelist(server, player);

    return NextResponse.json({
      success: result.success,
      message: result.message,
      source: result.source,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: 'Forbidden', message: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json(
        { error: error.error, message: error.message },
        { status: error.statusCode }
      );
    }

    console.error('Failed to add to whitelist:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to add to whitelist' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/players/whitelist?player=<name>&server=<name>
 */
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const player = searchParams.get('player');
    const server = searchParams.get('server');

    if (!player || !server) {
      return NextResponse.json(
        { error: 'BadRequest', message: 'Player and server are required' },
        { status: 400 }
      );
    }

    const session = await requireServerPermission(await headers(), server, 'manage');
    const client = createMcctlApiClient(getUserContext(session));

    const result = await client.removeFromWhitelist(server, player);

    return NextResponse.json({
      success: result.success,
      message: result.message,
      source: result.source,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: 'Forbidden', message: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json(
        { error: error.error, message: error.message },
        { status: error.statusCode }
      );
    }

    console.error('Failed to remove from whitelist:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to remove from whitelist' },
      { status: 500 }
    );
  }
}
