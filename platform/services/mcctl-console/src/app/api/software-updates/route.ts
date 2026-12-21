import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  MCCTL_UPDATE_PACKAGES,
  fetchLatestStableNpmVersion,
  hasStablePackageUpdate,
  readInstalledMcctlCliVersion,
  readInstalledServiceVersion,
  type McctlUpdatePackage,
} from '@minecraft-docker/shared/npm-package-updates';
import { AuthError, requireAdmin } from '@/lib/auth-utils';
import type { PackageUpdate } from '@/lib/software-updates';
import pkg from '../../../../package.json';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const CACHE_TTL_MS = 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;

interface RegistryResult {
  latestVersion: string | null;
  checkedAt: string | null;
  stale: boolean;
}
interface RegistryCache {
  latest?: { version: string; checkedAt: number };
  retryAt?: number;
  inFlight?: Promise<RegistryResult>;
}
const registryCache = new Map<McctlUpdatePackage, RegistryCache>();

function cachedResult(cache: RegistryCache, stale: boolean): RegistryResult {
  return {
    latestVersion: cache.latest?.version ?? null,
    checkedAt: cache.latest ? new Date(cache.latest.checkedAt).toISOString() : null,
    stale: stale && Boolean(cache.latest),
  };
}

function getLatest(name: McctlUpdatePackage): RegistryResult | Promise<RegistryResult> {
  let cache = registryCache.get(name);
  if (!cache) {
    cache = {};
    registryCache.set(name, cache);
  }
  const now = Date.now();
  if (cache.latest && now - cache.latest.checkedAt < CACHE_TTL_MS) return cachedResult(cache, false);
  if (cache.retryAt && now < cache.retryAt) return cachedResult(cache, true);
  if (cache.inFlight) return cache.inFlight;

  const entry = cache;
  entry.inFlight = fetchLatestStableNpmVersion(name).then((version) => {
    if (version) {
      entry.latest = { version, checkedAt: Date.now() };
      entry.retryAt = undefined;
      return cachedResult(entry, false);
    }
    entry.retryAt = Date.now() + FAILURE_BACKOFF_MS;
    return cachedResult(entry, true);
  }).finally(() => { entry.inFlight = undefined; });
  return entry.inFlight;
}

function getInstalled(name: McctlUpdatePackage): string | null {
  if (name === '@minecraft-docker/mcctl') return readInstalledMcctlCliVersion();
  const root = process.env.MCCTL_ROOT;
  const installed = root ? readInstalledServiceVersion(root, name) : null;
  return installed ?? (name === '@minecraft-docker/mcctl-console' ? pkg.version : null);
}

async function getPackageUpdate(name: McctlUpdatePackage): Promise<PackageUpdate> {
  const installedVersion = getInstalled(name);
  if (!installedVersion) {
    return { name, installedVersion, status: 'unknown_version', latestVersion: null, checkedAt: null, stale: false };
  }
  const registry = await getLatest(name);
  const status = !registry.latestVersion || registry.stale ? 'unavailable'
    : hasStablePackageUpdate(installedVersion, registry.latestVersion) ? 'update_available'
    : 'up_to_date';
  return { name, installedVersion, status, ...registry };
}

export async function GET() {
  try {
    await requireAdmin(await headers());
  } catch (error) {
    const status = error instanceof AuthError ? error.statusCode : 500;
    return NextResponse.json({ message: 'Unable to check software updates' }, { status, headers: NO_STORE });
  }

  if (process.env.MCCTL_RUNTIME === 'kubernetes') {
    return NextResponse.json({
      error: 'UnsupportedCapability', capability: 'hostServices',
      message: 'Manage host services through the Kubernetes deployment.',
    }, { status: 501 });
  }
  const packages = await Promise.all(MCCTL_UPDATE_PACKAGES.map(getPackageUpdate));
  return NextResponse.json({ packages }, { headers: NO_STORE });
}
