import { test, expect } from '@playwright/test';
import { spawnSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import {
  cleanupSchedules,
  cleanupSnapshots,
  createConfigSnapshotViaApi,
  createScheduleViaApi,
  getFirstServerName,
  listConfigSnapshotsViaApi,
  listSchedulesViaApi,
} from '../../fixtures/config-snapshot-helpers';

const platformRoot = process.env.E2E_MCCTL_ROOT;
const cli = join(__dirname, '../../../platform/services/cli/dist/index.js');

/**
 * Snapshot commands use the platform files and database directly. Run the
 * checkout's CLI against the same disposable platform as the test API.
 */
function runMcctl(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, 'config-snapshot', ...args], {
    encoding: 'utf-8',
    env: { ...process.env, MCCTL_ROOT: platformRoot },
    timeout: 10000,
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout,
    output: result.stdout + result.stderr,
  };
}

async function getServerName(): Promise<string> {
  const serverName = await getFirstServerName();
  if (!serverName) throw new Error('A disposable server is required for CLI snapshot tests');
  return serverName;
}

test.describe('Config Snapshot CLI', () => {
  test.skip(!platformRoot, 'E2E_MCCTL_ROOT must point to the local disposable platform used by the test API');

  test.beforeAll(() => {
    expect(existsSync(cli), 'Build the workspace CLI before running E2E tests').toBe(true);
  });

  test('help lists snapshot management commands', () => {
    const result = runMcctl('--help');
    expect(result.status, result.output).toBe(0);
    expect(result.stdout).toContain('config-snapshot create');
  });

  test('create, list and delete a snapshot', async () => {
    const serverName = await getServerName();
    const description = `CLI E2E snapshot ${Date.now()}`;
    const created = runMcctl('create', serverName, '--description', description);
    expect(created.status, created.output).toBe(0);

    const listed = runMcctl('list', serverName, '--json');
    expect(listed.status, listed.output).toBe(0);
    const snapshots = JSON.parse(listed.stdout) as Array<{ id: string; description: string }>;
    const snapshot = snapshots.find((item) => item.description === description);
    expect(snapshot).toBeDefined();
    if (!snapshot) return;

    try {
      const list = await listConfigSnapshotsViaApi(serverName);
      expect(list.snapshots).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: snapshot.id, description })]),
      );

      const deleted = runMcctl('delete', snapshot.id, '--force');
      expect(deleted.status, deleted.output).toBe(0);
      const remaining = await listConfigSnapshotsViaApi(serverName);
      expect(remaining.snapshots.some(({ id }) => id === snapshot.id)).toBe(false);
    } finally {
      await cleanupSnapshots(serverName, [snapshot.id]);
    }
  });

  test('diff compares two snapshots of the same configuration', async () => {
    const serverName = await getServerName();
    const base = await createConfigSnapshotViaApi(serverName, 'CLI diff base');
    const ids = [base.id];
    try {
      const comparison = await createConfigSnapshotViaApi(serverName, 'CLI diff comparison');
      ids.push(comparison.id);
      const result = runMcctl('diff', base.id, comparison.id, '--json');
      expect(result.status, result.output).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        baseSnapshotId: base.id,
        compareSnapshotId: comparison.id,
        hasChanges: false,
      });
    } finally {
      await cleanupSnapshots(serverName, ids);
    }
  });

  test('restore restores a saved configuration', async () => {
    const serverName = await getServerName();
    const snapshot = await createConfigSnapshotViaApi(serverName, 'CLI restore test');
    try {
      const result = runMcctl('restore', snapshot.id, '--force');
      expect(result.status, result.output).toBe(0);
      expect(result.stdout).toContain('Configuration restored from snapshot');
    } finally {
      await cleanupSnapshots(serverName, [snapshot.id]);
    }
  });

  test('help lists snapshot schedule commands', () => {
    const result = runMcctl('schedule', '--help');
    expect(result.status, result.output).toBe(0);
    expect(result.stdout).toContain('config-snapshot schedule add');
  });

  test('schedule add, list and remove a schedule', async () => {
    const serverName = await getServerName();
    const name = `CLI test schedule ${Date.now()}`;
    const cronExpression = '0 1 * * *';
    const created = runMcctl('schedule', 'add', '--server', serverName, '--cron', cronExpression, '--name', name, '--json');
    expect(created.status, created.output).toBe(0);
    const { id } = JSON.parse(created.stdout) as { id: string };

    try {
      const schedules = await listSchedulesViaApi(serverName);
      expect(schedules.schedules.find((schedule) => schedule.id === id))
        .toMatchObject({ id, name, serverName, cronExpression });

      const listed = runMcctl('schedule', 'list', '--server', serverName, '--json');
      expect(listed.status, listed.output).toBe(0);
      expect(JSON.parse(listed.stdout)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id, name })]),
      );

      const removed = runMcctl('schedule', 'remove', id, '--force');
      expect(removed.status, removed.output).toBe(0);
      const remaining = await listSchedulesViaApi(serverName);
      expect(remaining.schedules.some((schedule) => schedule.id === id)).toBe(false);
    } finally {
      await cleanupSchedules([id]);
    }
  });

  test('schedule disable and enable update the same schedule', async () => {
    const serverName = await getServerName();
    const schedule = await createScheduleViaApi({
      serverName, name: `CLI toggle schedule ${Date.now()}`, cronExpression: '0 2 * * *',
    });

    try {
      const disabled = runMcctl('schedule', 'disable', schedule.id);
      expect(disabled.status, disabled.output).toBe(0);
      const disabledList = await listSchedulesViaApi(serverName);
      expect(disabledList.schedules.find(({ id }) => id === schedule.id)).toHaveProperty('enabled', false);

      const enabled = runMcctl('schedule', 'enable', schedule.id);
      expect(enabled.status, enabled.output).toBe(0);
      const enabledList = await listSchedulesViaApi(serverName);
      expect(enabledList.schedules.find(({ id }) => id === schedule.id)).toHaveProperty('enabled', true);
    } finally {
      await cleanupSchedules([schedule.id]);
    }
  });

  test('snapshot listing is empty for an unknown server', () => {
    const result = runMcctl('list', 'e2e-nonexistent-server', '--json');
    expect(result.status, result.output).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([]);
  });

  test('diff returns an error for unknown snapshot IDs', () => {
    const result = runMcctl('diff', 'nonexistent-id-1', 'nonexistent-id-2');
    expect(result.status, result.output).toBe(1);
    expect(result.output).toMatch(/snapshot.*not found/i);
  });

  test('restore returns an error for an unknown snapshot', () => {
    const result = runMcctl('restore', 'nonexistent-snapshot-id', '--force');
    expect(result.status, result.output).toBe(1);
    expect(result.output).toMatch(/snapshot.*not found/i);
  });
});
