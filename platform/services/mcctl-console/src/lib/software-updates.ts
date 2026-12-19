import type { McctlUpdatePackage } from '@minecraft-docker/shared/npm-package-updates';

export interface PackageUpdate {
  name: McctlUpdatePackage;
  installedVersion: string | null;
  latestVersion: string | null;
  checkedAt: string | null;
  stale: boolean;
  status: 'update_available' | 'up_to_date' | 'unknown_version' | 'unavailable';
}

export interface SoftwareUpdatesResponse {
  packages: PackageUpdate[];
}

export const SOFTWARE_UPDATES_SETTINGS = '/settings#software-updates';
