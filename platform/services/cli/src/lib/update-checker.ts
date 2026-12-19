import { homedir } from 'os';
import { join } from 'path';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { colors } from '@minecraft-docker/shared';
import { fetchLatestStableNpmVersion, hasStablePackageUpdate } from '@minecraft-docker/shared/npm-package-updates';

const PACKAGE_NAME = '@minecraft-docker/mcctl';
const CACHE_FILE = join(homedir(), '.mcctl-update-check.json');
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 2000; // 2 seconds

interface CacheData {
  lastCheck: number;
  latestVersion: string;
}

interface PackageJson {
  version: string;
}

/**
 * Get the current installed version from package.json
 */
function getCurrentVersion(): string {
  try {
    // Read from the package.json in the dist directory's parent
    const packageJsonPath = new URL('../../package.json', import.meta.url);
    const packageJson: PackageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
    return packageJson.version;
  } catch {
    return '0.0.0';
  }
}

/**
 * Read cache file
 */
function readCache(): CacheData | null {
  try {
    if (!existsSync(CACHE_FILE)) {
      return null;
    }
    const data = readFileSync(CACHE_FILE, 'utf-8');
    return JSON.parse(data) as CacheData;
  } catch {
    return null;
  }
}

/**
 * Write cache file
 */
function writeCache(data: CacheData): void {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2));
  } catch {
    // Ignore write errors
  }
}

/**
 * Fetch latest version from npm registry
 */
function fetchLatestVersion(): Promise<string | null> {
  return fetchLatestStableNpmVersion(PACKAGE_NAME, FETCH_TIMEOUT_MS);
}

const isNewerVersion = hasStablePackageUpdate;

/**
 * Print update notification box
 */
function printUpdateNotification(currentVersion: string, latestVersion: string): void {
  const message1 = `Update available: ${currentVersion} → ${latestVersion}`;
  const message2 = `Run: npm i -g ${PACKAGE_NAME}`;
  const maxLen = Math.max(message1.length, message2.length);
  const padding = 2;
  const boxWidth = maxLen + padding * 2;

  const topBorder = '┌' + '─'.repeat(boxWidth) + '┐';
  const bottomBorder = '└' + '─'.repeat(boxWidth) + '┘';
  const emptyLine = '│' + ' '.repeat(boxWidth) + '│';

  const padLine = (text: string): string => {
    const leftPad = ' '.repeat(padding);
    const rightPad = ' '.repeat(boxWidth - text.length - padding);
    return '│' + leftPad + text + rightPad + '│';
  };

  console.log('');
  console.log(colors.yellow(topBorder));
  console.log(colors.yellow(emptyLine));
  console.log(colors.yellow(padLine(message1)));
  console.log(colors.yellow(padLine(message2)));
  console.log(colors.yellow(emptyLine));
  console.log(colors.yellow(bottomBorder));
  console.log('');
}

/**
 * Check if cache should be invalidated
 * Cache is invalid if:
 * 1. Cache doesn't exist
 * 2. Cache is older than CACHE_DURATION_MS (24 hours)
 * 3. Cached version is older than current version (user upgraded)
 */
function isCacheValid(cache: CacheData | null, currentVersion: string): boolean {
  if (!cache) return false;

  const now = Date.now();
  const isExpired = (now - cache.lastCheck) >= CACHE_DURATION_MS;
  if (isExpired) return false;

  // If cached version is older than current, invalidate cache
  // This handles the case where user upgraded but cache still has old "latest" version
  const cachedIsOlderThanCurrent = isNewerVersion(cache.latestVersion, currentVersion);
  if (cachedIsOlderThanCurrent) return false;

  return true;
}

/**
 * Check for updates and print notification if available
 */
/**
 * Get the current version (exported for update command)
 */
export function getInstalledVersion(): string {
  return getCurrentVersion();
}

/**
 * Force fetch latest version from npm (ignores cache)
 */
export async function fetchLatestVersionForced(): Promise<string | null> {
  return fetchLatestVersion();
}

/**
 * Get cached latest version if available
 */
export function getCachedVersion(): string | null {
  const cache = readCache();
  return cache?.latestVersion ?? null;
}

/**
 * Clear the update check cache
 */
export function clearCache(): void {
  try {
    if (existsSync(CACHE_FILE)) {
      unlinkSync(CACHE_FILE);
    }
  } catch {
    // Ignore errors
  }
}

/**
 * Compare versions and return if update is available
 */
export function isUpdateAvailable(currentVersion: string, latestVersion: string): boolean {
  return isNewerVersion(currentVersion, latestVersion);
}

/**
 * Check for updates and print notification if available
 */
export async function checkForUpdates(): Promise<void> {
  try {
    const currentVersion = getCurrentVersion();
    const cache = readCache();

    // Check if cache is valid
    if (isCacheValid(cache, currentVersion)) {
      // Use cached version
      if (isNewerVersion(currentVersion, cache!.latestVersion)) {
        printUpdateNotification(currentVersion, cache!.latestVersion);
      }
      return;
    }

    // Fetch latest version from npm
    const latestVersion = await fetchLatestVersion();

    if (latestVersion) {
      // Update cache
      writeCache({
        lastCheck: Date.now(),
        latestVersion,
      });

      // Check if update is available
      if (isNewerVersion(currentVersion, latestVersion)) {
        printUpdateNotification(currentVersion, latestVersion);
      }
    }
  } catch {
    // Silently ignore any errors - don't disrupt the user
  }
}
