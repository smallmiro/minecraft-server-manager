import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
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

function readPnpmShimVersion(shim: string): string | null {
  const stat = statSync(shim);
  if (!stat.isFile() || stat.size > 32_768) return null;
  const content = readFileSync(shim, 'utf8');
  if (!content.startsWith('#!/bin/sh\n')) return null;

  const marker = /^# cmd-shim-target=(.+)$/m.exec(content)?.[1];
  const relativeTarget = /^\s*exec (?:node|"\$basedir\/node")\s+"\$basedir\/([^"$`\\\r\n]+)"\s+"\$@"\s*$/m.exec(content)?.[1];
  const target = marker && isAbsolute(marker) ? marker : relativeTarget && resolve(dirname(shim), relativeTarget);
  if (!target || !target.endsWith('/node_modules/@minecraft-docker/mcctl/dist/index.js') || !existsSync(target)) return null;
  return readPackageVersion(join(dirname(dirname(target)), 'package.json'), MCCTL_UPDATE_PACKAGES[0]);
}

/** Read the package behind an npm bin link or pnpm shim without executing it. */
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
        readPackageVersion(join(dirname(binDir), 'package.json'), name) ??
        readPnpmShimVersion(executable);
    } catch {
      return null;
    }
  }
  return null;
}
