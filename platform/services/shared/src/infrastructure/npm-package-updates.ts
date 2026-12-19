import { accessSync, constants, existsSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { gt, prerelease, valid } from 'semver';

export const MCCTL_UPDATE_PACKAGES = [
  '@minecraft-docker/mcctl',
  '@minecraft-docker/mcctl-api',
  '@minecraft-docker/mcctl-console',
  '@minecraft-docker/shared',
] as const;
export type McctlUpdatePackage = (typeof MCCTL_UPDATE_PACKAGES)[number];

export function hasStablePackageUpdate(installed: string, latest: string): boolean {
  const current = valid(installed);
  const next = valid(latest);
  return Boolean(current && next && !prerelease(next) && gt(next, current));
}

/** Same registry view the default npm install and mcctl update use. */
export async function fetchLatestStableNpmVersion(packageName: string, timeoutMs = 5000): Promise<string | null> {
  try {
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`,
      { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' },
    );
    if (!response.ok) return null;
    const data = await response.json() as { version?: unknown };
    const version = typeof data.version === 'string' ? valid(data.version) : null;
    return version && !prerelease(version) ? version : null;
  } catch {
    return null;
  }
}

function readPackageVersion(manifest: string, packageName?: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version?: unknown };
    if (packageName && pkg.name !== packageName) return null;
    return typeof pkg.version === 'string' ? valid(pkg.version) : null;
  } catch {
    return null;
  }
}

export function readInstalledServiceVersion(platformRoot: string, packageName: string): string | null {
  const serviceManifest = join(platformRoot, '.services', 'node_modules', packageName, 'package.json');
  const serviceVersion = existsSync(serviceManifest) ? readPackageVersion(serviceManifest) : null;
  return serviceVersion ?? readPackageVersion(join(platformRoot, 'node_modules', packageName, 'package.json'));
}

/** Read the package behind the npm bin link without executing anything from PATH. */
export function readInstalledMcctlCliVersion(path = process.env.PATH ?? ''): string | null {
  for (const directory of path.split(delimiter).filter(Boolean)) {
    const bin = join(directory, 'mcctl');
    try {
      accessSync(bin, constants.X_OK);
    } catch {
      continue;
    }
    try {
      const executable = realpathSync(bin);
      const binDir = dirname(executable);
      const name = MCCTL_UPDATE_PACKAGES[0];
      return readPackageVersion(join(binDir, 'package.json'), name) ??
        readPackageVersion(join(dirname(binDir), 'package.json'), name);
    } catch {
      return null;
    }
  }
  return null;
}
