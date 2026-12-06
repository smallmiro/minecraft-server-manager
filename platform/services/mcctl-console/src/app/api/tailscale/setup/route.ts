import { NextResponse } from 'next/server';
import { tailscaleRoute } from '../handler';
import type { TailscaleSetupRequest } from '@/ports/api/IMcctlApiClient';

export const dynamic = 'force-dynamic';

/** POST /api/tailscale/setup - admin only. The auth key is forwarded, never logged. */
export async function POST(request: Request) {
  let body: TailscaleSetupRequest;
  try {
    body = (await request.json()) as TailscaleSetupRequest;
  } catch {
    return NextResponse.json({ error: 'BadRequest', message: 'Invalid JSON body' }, { status: 400 });
  }
  return tailscaleRoute(true, 'set up tailscale', (c) => {
    const { authKey, hostname, proxyProtocol, recreateRouter } = body ?? {};
    return c.setupTailscale({ authKey, hostname, proxyProtocol, recreateRouter });
  });
}
