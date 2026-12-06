import { tailscaleRoute } from '../handler';
import { McctlApiError } from '@/adapters/McctlApiAdapter';
import type { TailscaleSetupRequest } from '@/ports/api/IMcctlApiClient';

export const dynamic = 'force-dynamic';

/** POST /api/tailscale/setup - admin only. The auth key is forwarded, never logged. */
export async function POST(request: Request) {
  // Auth runs first inside tailscaleRoute; the body is parsed only for an admin.
  return tailscaleRoute(true, 'set up tailscale', async (c) => {
    let body: TailscaleSetupRequest;
    try {
      body = (await request.json()) as TailscaleSetupRequest;
    } catch {
      throw new McctlApiError(400, 'BadRequest', 'Invalid JSON body');
    }
    const { authKey, hostname, proxyProtocol, recreateRouter } = body ?? {};
    return c.setupTailscale({ authKey, hostname, proxyProtocol, recreateRouter });
  });
}
