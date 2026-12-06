import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { db } from './db';
import * as schema from './schema';
import { applyPlatformAuthEnv, platformEnvValue } from './platform-env';

applyPlatformAuthEnv();

const baseURL = process.env.BETTER_AUTH_BASE_URL || `http://localhost:${process.env.PORT || 5000}`;
const isHttps = baseURL.startsWith('https://');

/**
 * Check if an origin is from a private/local network.
 * Allows sign-out and other auth operations from LAN IP addresses.
 */
export function isPrivateOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const hostname = url.hostname;
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      // Tailscale CGNAT 100.64.0.0/10 (not *.ts.net: Funnel can publish public pages there)
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(hostname) ||
      hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}

/**
 * The exact https origin of the Tailscale sidecar console address, or undefined.
 * Never a *.ts.net wildcard: any tailnet can publish public pages there with Funnel.
 */
export function tailscaleConsoleOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

const CONSOLE_URL_TTL_MS = 10_000;
let consoleUrlCache: { at: number; origin: string | undefined } | undefined;

/** The Tailscale console origin, re-read from env/.env at most every 10 s (auth runs on every request). */
function cachedTailscaleOrigin(): string | undefined {
  const now = Date.now();
  if (!consoleUrlCache || now - consoleUrlCache.at >= CONSOLE_URL_TTL_MS) {
    consoleUrlCache = { at: now, origin: tailscaleConsoleOrigin(platformEnvValue('TAILSCALE_CONSOLE_URL')) };
  }
  return consoleUrlCache.origin;
}

/**
 * Trusted origins, evaluated per request so a changed TAILSCALE_CONSOLE_URL in
 * .env applies within 10 s, without a console restart (platformEnvValue reads .env on demand;
 * the key is deliberately not copied into process.env at startup).
 */
export function getTrustedOrigins(request?: Request): (string | null | undefined)[] {
  const origins: (string | null | undefined)[] = [
    'http://localhost:5000',
    'http://localhost:3000',
    baseURL,
    process.env.NEXT_PUBLIC_APP_URL,
  ];
  // Also trust the origin from the current request if it's from a private network
  const origin = request?.headers.get('origin');
  if (origin) {
    if (isPrivateOrigin(origin)) origins.push(origin);
    origins.push(cachedTailscaleOrigin());
  }
  return origins;
}

/**
 * Better Auth server configuration
 */
export const auth = betterAuth({
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: 'sqlite',
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // Update session age every 24 hours
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // 5 minutes
    },
  },
  advanced: {
    useSecureCookies: isHttps, // HTTP 환경에서는 Secure 쿠키 비활성화
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'user',
        input: false,
      },
    },
  },
  plugins: [
    admin({
      defaultRole: 'user',
      adminRole: 'admin',
    }),
  ],
  trustedOrigins: (request) => getTrustedOrigins(request),
});

export type Auth = typeof auth;

/**
 * Typed session including additionalFields (role, banned, etc.)
 * Better Auth's TypeScript inference doesn't include additionalFields automatically.
 */
export interface AuthSession {
  session: {
    id: string;
    createdAt: Date;
    updatedAt: Date;
    userId: string;
    expiresAt: Date;
    token: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  };
  user: {
    id: string;
    createdAt: Date;
    updatedAt: Date;
    email: string;
    emailVerified: boolean;
    name: string;
    image?: string | null;
    role: string;
    banned?: boolean;
    banReason?: string | null;
    banExpires?: number | null;
  };
}

/**
 * Typed wrapper for auth.api.getSession
 * Returns session with role field properly typed.
 */
export async function getServerSession(reqHeaders: Headers): Promise<AuthSession | null> {
  return auth.api.getSession({ headers: reqHeaders }) as Promise<AuthSession | null>;
}
