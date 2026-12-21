import { randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { TailscaleSetupRequest } from '@/ports/api/IMcctlApiClient';
import { platformEnvValue } from './platform-env';

const EXPIRY_MS = 8 * 60_000;
const AUTHORIZE_URL = 'https://login.tailscale.com/a/oauth_authorize';
const TOKEN_URL = 'https://api.tailscale.com/api/v2/oauth/token';
type SetupOptions = Pick<TailscaleSetupRequest, 'hostname' | 'proxyProtocol' | 'recreateRouter'>;

interface PendingConsent {
  state: string;
  expiresAt: number;
  redirectUri: string;
  clientId: string;
  setup: SetupOptions;
}

// Both routes run on the same Console process, even when bundled into different route modules.
const globals = globalThis as typeof globalThis & { mcctlTailscaleConsent?: Map<string, PendingConsent> };
const pendingConsent = globals.mcctlTailscaleConsent ??= new Map<string, PendingConsent>();

export function tailscaleOAuthConfiguration() {
  const clientId = platformEnvValue('MCCTL_TAILSCALE_OAUTH_CLIENT_ID')?.trim();
  const secretFile = platformEnvValue('MCCTL_TAILSCALE_OAUTH_CLIENT_SECRET_FILE')?.trim();
  const redirectUri = platformEnvValue('MCCTL_TAILSCALE_OAUTH_REDIRECT_URI')?.trim();
  if (!clientId || !secretFile || !isAbsolute(secretFile) || !redirectUri) return undefined;
  try {
    const url = new URL(redirectUri);
    if (url.protocol !== 'https:' || url.pathname !== '/api/tailscale/oauth/callback' ||
        url.username || url.password || url.search || url.hash) return undefined;
    return { clientId, secretFile, redirectUri, origin: url.origin };
  } catch {
    return undefined;
  }
}

type OAuthConfiguration = NonNullable<ReturnType<typeof tailscaleOAuthConfiguration>>;

export function beginTailscaleConsent(config: OAuthConfiguration, sessionId: string, setup: SetupOptions): string {
  const now = Date.now();
  pendingConsent.forEach((request, id) => {
    if (request.expiresAt <= now) pendingConsent.delete(id);
  });
  if (!pendingConsent.has(sessionId) && pendingConsent.size >= 128) throw new Error('Too many pending requests');
  const state = randomBytes(32).toString('base64url');
  const { redirectUri, clientId } = config;
  pendingConsent.set(sessionId, { state, expiresAt: now + EXPIRY_MS, redirectUri, clientId, setup });
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'auth_keys:create:once', state,
  }).toString();
  return url.href;
}

export function consumeTailscaleConsent(config: OAuthConfiguration, sessionId: string, state: string | null): SetupOptions | undefined {
  const request = pendingConsent.get(sessionId);
  if (!state || !request || request.state !== state || request.expiresAt <= Date.now() ||
      request.redirectUri !== config.redirectUri || request.clientId !== config.clientId) return undefined;
  pendingConsent.delete(sessionId);
  return request.setup;
}

export async function exchangeTailscaleCode(config: OAuthConfiguration, code: string): Promise<string> {
  const file = await open(config.secretFile, 'r');
  let clientSecret: string;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 4096) throw new Error('Invalid client secret file');
    clientSecret = (await file.readFile('utf8')).trim();
    if (!clientSecret) throw new Error('Missing Tailscale client secret');
  } finally {
    await file.close();
  }

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: config.clientId,
      client_secret: clientSecret, redirect_uri: config.redirectUri,
    }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Tailscale rejected the authorization code');
  const body = await res.json() as { access_token?: unknown };
  if (typeof body.access_token !== 'string' || !/^[!-~]{1,16384}$/.test(body.access_token)) {
    throw new Error('Tailscale returned an invalid provisioning token');
  }
  return body.access_token;
}
