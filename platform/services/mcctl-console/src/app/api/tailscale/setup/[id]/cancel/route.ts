import { tailscaleRoute } from '../../../handler';

export const dynamic = 'force-dynamic';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return tailscaleRoute(true, 'cancel Tailscale registration', async (client) => {
    return client.cancelTailscaleRegistration((await params).id);
  });
}
