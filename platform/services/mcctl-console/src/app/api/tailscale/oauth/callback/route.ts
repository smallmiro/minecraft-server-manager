import { headers } from 'next/headers';
import { createMcctlApiClient } from '@/adapters/McctlApiAdapter';
import { apiUserHeader } from '@/lib/api-user-header';
import { requireAdmin } from '@/lib/auth-utils';
import {
  consumeTailscaleConsent, exchangeTailscaleCode, tailscaleOAuthConfiguration,
} from '@/lib/tailscale-oauth';

export const dynamic = 'force-dynamic';

const PRIVATE_HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export async function GET(request: Request) {
  if (process.env.MCCTL_RUNTIME === 'kubernetes') {
    return Response.json({ error: 'UnsupportedCapability', capability: 'hostServices',
      message: 'Configure Tailscale through the Kubernetes deployment.' }, { status: 501 });
  }
  const config = tailscaleOAuthConfiguration();
  const back = (status: 'started' | 'denied' | 'invalid' | 'failed') => new Response(null, {
    status: 303,
    headers: { ...PRIVATE_HEADERS, Location: `${config?.origin ?? ''}/settings?tailscaleOAuth=${status}#tailscale` },
  });
  if (!config) return back('invalid');

  try {
    const session = await requireAdmin(await headers());
    const params = new URL(request.url).searchParams;
    const state = params.get('state');
    if (params.get('error') === 'access_denied') {
      if (state) consumeTailscaleConsent(config, session.session.id, state);
      return back('denied');
    }
    const code = params.get('code');
    if (!code || code.length > 8192 || params.getAll('code').length !== 1 || params.getAll('state').length !== 1) {
      return back('invalid');
    }
    const options = consumeTailscaleConsent(config, session.session.id, state);
    if (!options) return back('invalid');

    const token = await exchangeTailscaleCode(config, code);
    const client = createMcctlApiClient({ username: apiUserHeader(session.user), role: session.user.role });
    await client.registerTailscaleOAuth(token, options);
    return back('started');
  } catch {
    return back('failed');
  }
}
