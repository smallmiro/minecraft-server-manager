import { managementApiUrl } from '@/lib/management-api';
import { NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { headers } from 'next/headers';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

/**
 * GET /api/audit-logs/stats
 * Proxy to mcctl-api: Get audit log statistics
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

    const apiUrl = managementApiUrl();
    const apiKey = process.env.MCCTL_API_KEY || '';

    const response = await fetch(`${apiUrl}/api/audit-logs/stats`, {
      headers: {
        'X-API-Key': apiKey,
        'X-User': apiUserHeader(session.user),
        'X-Role': session.user.role || 'user',
      },
    });

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({
        error: 'UnknownError',
        message: response.statusText,
      }));
      return NextResponse.json(errorBody, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('Failed to fetch audit log stats:', error);
    return NextResponse.json(
      { error: 'InternalServerError', message: 'Failed to fetch audit log statistics' },
      { status: 500 }
    );
  }
}
