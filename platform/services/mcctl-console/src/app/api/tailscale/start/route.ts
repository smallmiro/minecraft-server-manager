import { tailscaleRoute } from '../handler';

export const dynamic = 'force-dynamic';

/** POST /api/tailscale/start - admin only */
export async function POST() {
  return tailscaleRoute(true, 'start tailscale', (c) => c.startTailscale());
}
