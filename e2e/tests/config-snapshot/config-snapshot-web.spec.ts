import type { Page } from '@playwright/test';
import { test, expect } from '../../fixtures/auth';
import {
  cleanupSnapshots,
  createConfigSnapshotViaApi,
  getFirstServerName,
  listConfigSnapshotsViaApi,
} from '../../fixtures/config-snapshot-helpers';

const snapshotsURL = '/backups?tab=config-snapshots';

function serverCard(page: Page, serverName: string) {
  return page.locator('.MuiCard-root').filter({
    has: page.getByRole('heading', { name: serverName, exact: true }),
  });
}

test.describe('Config Snapshot Web Console', () => {
  test('switches the backup tab and restores selection after reload', async ({ authenticatedPage: page }) => {
    await page.goto('/backups');
    await expect(page.getByRole('heading', { name: 'Backups', exact: true })).toBeVisible();
    const worldBackups = page.getByRole('tab', { name: 'World Backups' });
    const configSnapshots = page.getByRole('tab', { name: 'Config Snapshots' });
    await expect(worldBackups).toHaveAttribute('aria-selected', 'true');

    await configSnapshots.click();
    await expect(page).toHaveURL(/\/backups\?tab=config-snapshots$/);
    await expect(configSnapshots).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(/Config snapshots capture server configuration files/)).toBeVisible();

    await page.reload();
    await expect(configSnapshots).toHaveAttribute('aria-selected', 'true');
    await worldBackups.click();
    await expect(page).toHaveURL(/\/backups$/);
    await expect(worldBackups).toHaveAttribute('aria-selected', 'true');
  });

  test('shows the snapshot server list or its empty state', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    await page.goto(snapshotsURL);
    if (serverName) {
      const card = serverCard(page, serverName);
      await expect(card.getByRole('button', { name: 'Create Snapshot' })).toBeEnabled();
    } else {
      await expect(page.getByText('No servers found', { exact: true })).toBeVisible();
    }
  });

  test('opens and dismisses the create dialog', async ({ authenticatedPage: page }) => {
    await page.goto(snapshotsURL);
    const openDialog = page.getByRole('button', { name: 'Create Snapshot', exact: true }).first();
    await openDialog.click();
    const dialog = page.getByRole('dialog', { name: 'Create Config Snapshot' });

    await expect(dialog.getByRole('combobox')).toBeVisible();
    await expect(dialog.getByLabel('Description (optional)')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Create Snapshot' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();

    await openDialog.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('creates a snapshot and updates the server summary', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    if (!serverName) return test.skip(true, 'Requires a server on the disposable E2E API');

    const { total } = await listConfigSnapshotsViaApi(serverName);
    const createdIds: string[] = [];
    try {
      await page.goto(snapshotsURL);
      await expect(serverCard(page, serverName)).toBeVisible();
      await page.getByRole('button', { name: 'Create Snapshot', exact: true }).first().click();

      const dialog = page.getByRole('dialog', { name: 'Create Config Snapshot' });
      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: serverName, exact: true }).click();
      await dialog.getByLabel('Description (optional)').fill('Created from the E2E console');
      const response = page.waitForResponse((res) => (
        new URL(res.url()).pathname === `/api/servers/${encodeURIComponent(serverName)}/config-snapshots` &&
        res.request().method() === 'POST'
      ));
      await dialog.getByRole('button', { name: 'Create Snapshot' }).click();
      const created = await response;
      expect(created.status()).toBe(201);
      createdIds.push((await created.json()).id);

      await expect(dialog).toBeHidden();
      const summary = total ? `${total + 1} snapshots total` : '1 snapshot total';
      await expect(serverCard(page, serverName).getByText(summary, { exact: true })).toBeVisible();
    } finally {
      await cleanupSnapshots(serverName, createdIds);
    }
  });

  test('opens the schedules panel and the add schedule form', async ({ authenticatedPage: page }) => {
    await page.goto(snapshotsURL);
    await page.getByRole('button', { name: 'Manage Schedules' }).click();
    await expect(page.getByRole('heading', { name: 'Config Snapshot Schedules' })).toBeVisible();

    await page.getByRole('button', { name: 'Add Schedule' }).click();
    await expect(page.getByRole('textbox', { name: 'Schedule Name' })).toBeVisible();
  });

  test('shows the differences between snapshots from the server card', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    if (!serverName) return test.skip(true, 'Requires a server on the disposable E2E API');

    const createdIds: string[] = [];
    try {
      const base = await createConfigSnapshotViaApi(serverName, 'Console diff base');
      if (!base) throw new Error(`Could not capture the config for ${serverName}`);
      createdIds.push(base.id);
      const compare = await createConfigSnapshotViaApi(serverName, 'Console diff comparison');
      if (!compare) throw new Error(`Could not capture the config for ${serverName}`);
      createdIds.push(compare.id);

      await page.goto(snapshotsURL);
      await serverCard(page, serverName).getByRole('button', { name: 'View Diff' }).click();
      const dialog = page.getByRole('dialog', { name: /Config Diff/ });
      await expect(dialog.getByText('No changes', { exact: true })).toBeVisible();
      await dialog.getByRole('button', { name: 'Close diff dialog' }).click();
      await expect(dialog).toBeHidden();
    } finally {
      await cleanupSnapshots(serverName, createdIds);
    }
  });

  test('can preview and cancel a restore from server config history', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    if (!serverName) return test.skip(true, 'Requires a server on the disposable E2E API');

    const description = 'E2E console restore preview';
    const snapshot = await createConfigSnapshotViaApi(serverName, description);
    if (!snapshot) throw new Error(`Could not capture the config for ${serverName}`);
    try {
      await page.goto(`/servers/${encodeURIComponent(serverName)}`);
      await page.getByRole('tab', { name: 'Config History' }).click();
      await expect(page.getByText(description, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Restore snapshot' }).first().click();

      const dialog = page.getByRole('dialog', { name: 'Restore Configuration' });
      await expect(dialog.getByText(`"${description}"`, { exact: true })).toBeVisible();
      await expect(dialog.getByRole('checkbox', { name: /create safety snapshot before restoring/i })).toBeChecked();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
    } finally {
      await cleanupSnapshots(serverName, [snapshot.id]);
    }
  });
});
