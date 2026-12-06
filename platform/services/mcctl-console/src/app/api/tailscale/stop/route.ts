import { tailscaleRoute } from '../handler';

export const dynamic = 'force-dynamic';

/** POST /api/tailscale/stop - admin only */
export async function POST() {
  return tailscaleRoute(true, 'stop tailscale', (c) => c.stopTailscale());
}
