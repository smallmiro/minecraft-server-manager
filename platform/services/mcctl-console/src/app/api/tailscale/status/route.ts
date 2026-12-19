import { tailscaleOAuthConfiguration } from '@/lib/tailscale-oauth';
import { tailscaleRoute } from '../handler';

export const dynamic = 'force-dynamic';

/** GET /api/tailscale/status - any signed-in user (authUrl is admin-only upstream) */
export async function GET() {
  return tailscaleRoute(false, 'fetch tailscale status', async (client, session) => {
    const status = await client.getTailscaleStatus();
    const oauth = session.user.role === 'admin' ? tailscaleOAuthConfiguration() : undefined;
    return { ...status, ...(oauth ? { oauthOrigin: oauth.origin } : {}) };
  });
}
