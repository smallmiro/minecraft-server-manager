import { tailscaleRoute } from '../handler';
import { beginTailscaleConsent, tailscaleOAuthConfiguration } from '@/lib/tailscale-oauth';
import { McctlApiError } from '@/adapters/McctlApiAdapter';
import type { TailscaleSetupRequest } from '@/ports/api/IMcctlApiClient';

export const dynamic = 'force-dynamic';

/** POST /api/tailscale/setup - admin only. The auth key is forwarded, never logged. */
export async function POST(request: Request) {
  // Auth runs first inside tailscaleRoute; the body is parsed only for an admin.
  return tailscaleRoute(true, 'set up tailscale', async (c, session) => {
    let body: TailscaleSetupRequest;
    try {
      body = (await request.json()) as TailscaleSetupRequest;
    } catch {
      throw new McctlApiError(400, 'BadRequest', 'Invalid JSON body');
    }
    const { authKey, hostname, proxyProtocol, recreateRouter, login } = body ?? {};
    if (login === 'oauth') {
      const config = tailscaleOAuthConfiguration();
      if (!config || request.headers.get('origin') !== config.origin || !session.session?.id || authKey) {
        throw new McctlApiError(400, 'BadRequest', 'Open the HTTPS console address configured for Tailscale OAuth and try again');
      }
      return { authorizeUrl: beginTailscaleConsent(config, session.session.id, { hostname, proxyProtocol, recreateRouter }) };
    }
    return c.setupTailscale({ authKey, hostname, proxyProtocol, recreateRouter, ...(login !== undefined ? { login } : {}) });
  });
}
