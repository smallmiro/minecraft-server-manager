import { headers } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { createMcctlApiClient, McctlApiError } from '@/adapters/McctlApiAdapter';
import { AuthError, requireAdmin } from '@/lib/auth-utils';
import { apiUserHeader } from '@/lib/api-user-header';
import type { WorldJobRequest } from '@/ports/api/IMcctlApiClient';

export async function proxyJobs(request?: NextRequest) {
  if (process.env.MCCTL_RUNTIME !== 'kubernetes') {
    return NextResponse.json({ message: 'Cluster jobs unavailable.' }, { status: 404 });
  }
  try {
    const { user } = await requireAdmin(await headers());
    const client = createMcctlApiClient({ username: apiUserHeader(user), role: 'admin' });
    if (!request) return NextResponse.json(await client.getWorldJobs());

    const job: WorldJobRequest = await request.json().catch(() => null);
    if (!job || !['backup', 'restore', 'map'].includes(job.action) ||
        (job.action === 'restore' && (job.confirm !== true || !job.backupId))) {
      return NextResponse.json({ message: 'Specify a job and confirm the backup ID for restores.' }, { status: 400 });
    }
    const result = await client.runWorldJob(job);
    return NextResponse.json(result, { status: result.status === 'running' ? 202 : 200 });
  } catch (error) {
    if (error instanceof AuthError || error instanceof McctlApiError) {
      return NextResponse.json({ message: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ message: 'Cluster jobs unavailable.' }, { status: 503 });
  }
}
