import { join } from 'node:path';
import {
  type IConfigSnapshotUseCase,
  type ConfigSnapshot,
  type SnapshotDiff,
  serverExistsAsync,
  getContainerStatusAsync,
  invalidateContainerStates,
} from '@minecraft-docker/shared';
import { config } from '../config/index.js';
import { currentContainer } from '../plugins/container.js';

/** The app's use case: config-snapshots.db has one handle, owned by the container (#673). */
export function getConfigSnapshotUseCase(): IConfigSnapshotUseCase {
  return currentContainer().configSnapshotUseCase();
}

/**
 * Create a config snapshot for a server
 */
export async function createSnapshot(
  serverName: string,
  description?: string
): Promise<ConfigSnapshot> {
  const uc = getConfigSnapshotUseCase();
  return uc.create(serverName, description);
}

/**
 * List config snapshots for a server
 */
export async function listSnapshots(
  serverName: string,
  limit?: number,
  offset?: number
): Promise<{ snapshots: ConfigSnapshot[]; total: number }> {
  const uc = getConfigSnapshotUseCase();
  const snapshots = await uc.list(serverName, limit, offset);
  const total = await uc.count(serverName);
  return { snapshots, total };
}

/**
 * Get a config snapshot by ID
 */
export async function getSnapshotById(
  id: string
): Promise<ConfigSnapshot | null> {
  const uc = getConfigSnapshotUseCase();
  return uc.findById(id);
}

/**
 * Delete a config snapshot
 */
export async function deleteSnapshot(id: string): Promise<void> {
  const uc = getConfigSnapshotUseCase();
  return uc.delete(id);
}

/**
 * Compare two snapshots
 */
export async function diffSnapshots(
  id1: string,
  id2: string
): Promise<SnapshotDiff> {
  const uc = getConfigSnapshotUseCase();
  return uc.diff(id1, id2);
}

/**
 * Restore a config snapshot
 */
export async function restoreSnapshot(
  snapshotId: string,
  force?: boolean
): Promise<void> {
  const uc = getConfigSnapshotUseCase();
  return uc.restore(snapshotId, force);
}

/**
 * Check if a server exists. Rejects when the runtime cannot be asked, as isServerRunning does.
 */
export async function checkServerExists(serverName: string): Promise<boolean> {
  invalidateContainerStates();
  return serverExistsAsync(serverName, join(config.mcctlRoot, 'servers'));
}

/**
 * Check if a server container is running (or paused or restarting). Rejects (RuntimeUnavailableError)
 * when the runtime cannot be asked: "cannot tell" is not "stopped" (#669).
 */
export async function isServerRunning(serverName: string): Promise<boolean> {
  invalidateContainerStates(); // a cached answer can predate a start by two seconds
  return ['running', 'paused', 'restarting'].includes(await getContainerStatusAsync(`mc-${serverName}`));
}
