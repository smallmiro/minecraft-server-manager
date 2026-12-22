import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { createMcctlApiClient, McctlApiError } from '@/adapters/McctlApiAdapter';
import type { IMcctlApiClient } from '@/ports/api/IMcctlApiClient';
import { requireAuth, requireAdmin, AuthError } from '@/lib/auth-utils';
import { apiUserHeader } from '@/lib/api-user-header';

/**
 * Shared BFF wrapper for /api/tailscale/*: session (or admin) check, X-User/X-Role
 * forwarding, and error status/message passthrough (409 busy, 400 key, 504 timeout).
 */
export async function tailscaleRoute(
  admin: boolean,
  label: string,
  call: (client: IMcctlApiClient, session: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>
): Promise<NextResponse> {
  try {
    const h = await headers();
    const session = admin ? await requireAdmin(h) : await requireAuth(h);
    if (process.env.MCCTL_RUNTIME === 'kubernetes') {
      return NextResponse.json({
        error: 'UnsupportedCapability', capability: 'hostServices',
        message: 'Manage host services through the Kubernetes deployment.',
      }, { status: 501 });
    }
    const client = createMcctlApiClient({
      username: apiUserHeader(session.user),
      role: session.user.role || 'user',
    });
    return NextResponse.json(await call(client, session), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: error.statusCode === 403 ? 'Forbidden' : 'Unauthorized', message: error.message },
        { status: error.statusCode }
      );
    }
    if (error instanceof McctlApiError) {
      return NextResponse.json({ error: error.error, message: error.message }, { status: error.statusCode });
    }
    console.error(`Failed to ${label}:`, error);
    return NextResponse.json(
      { error: 'InternalServerError', message: `Failed to ${label}` },
      { status: 500 }
    );
  }
}
