import { tailscaleRoute } from '../handler';

export const dynamic = 'force-dynamic';

/** GET /api/tailscale/status - any signed-in user (authUrl is admin-only upstream) */
export async function GET() {
  return tailscaleRoute(false, 'fetch tailscale status', (c) => c.getTailscaleStatus());
}
