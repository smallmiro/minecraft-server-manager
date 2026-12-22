import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { createMcctlApiClient } from '@/adapters/McctlApiAdapter';
import { AuthError, requireAuth } from '@/lib/auth-utils';
import { apiUserHeader } from '@/lib/api-user-header';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { user } = await requireAuth(await headers());
    const client = createMcctlApiClient({ username: apiUserHeader(user), role: user.role || 'user' });
    const result = await client.getCapabilities();
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ message: 'Authentication required' }, { status: error.statusCode });
    }
    return NextResponse.json({ message: 'Runtime capabilities unavailable' }, { status: 503 });
  }
}
