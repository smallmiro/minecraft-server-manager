import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ECOSYSTEM_CONFIG_FILE } from './pm2-utils.js';

export interface ApiSettings {
  url?: string;
  key?: string;
}

/** Modes in which mcctl-api does not look at a key. */
const KEYLESS_MODES = ['ip-whitelist', 'disabled'];

/**
 * Where `mcctl mcp` connects. MCCTL_API_URL/MCCTL_API_KEY win; with neither set,
 * the mcctl-api of the installation in `root`, over loopback only, so that no
 * AI client configuration has to hold the key. A half-set environment is left
 * as it is: the local key must never go to an address from elsewhere.
 */
export function apiSettings(env: NodeJS.ProcessEnv, root: string): ApiSettings {
  if (env.MCCTL_API_URL || env.MCCTL_API_KEY) return { url: env.MCCTL_API_URL, key: env.MCCTL_API_KEY };
  const path = join(root, ECOSYSTEM_CONFIG_FILE);
  if (!existsSync(path)) return { url: undefined, key: undefined };

  // Text parse, never evaluated. Only the mcctl-api app: the console has its own PORT.
  const app = readFileSync(path, 'utf-8').split(/(?=\bname\s*:)/).find((part) => /^name\s*:\s*['"]mcctl-api['"]/.test(part));
  if (!app) return { url: undefined, key: undefined };
  const value = (name: string) => new RegExp(`^[ \\t]*${name}[ \\t]*:[ \\t]*['"]?([^'",\\s]+)`, 'm').exec(app)?.[1];
  const mode = value('AUTH_MODE');
  return {
    url: `http://127.0.0.1:${value('PORT') ?? '5001'}`,
    key: value('AUTH_API_KEY') ?? (mode && KEYLESS_MODES.includes(mode) ? 'local' : undefined),
  };
}
