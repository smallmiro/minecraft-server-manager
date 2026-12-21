import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth';
import { getFirstServerName } from '../fixtures/config-snapshot-helpers';

async function openCreateDialog(page: Page) {
  await page.goto('/servers');
  await page.getByTestId('page-hero').getByRole('button', { name: 'Create Server' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create New Server' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Server Management', () => {
  test('displays the server inventory', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    await page.goto('/servers');

    await expect(page.getByRole('heading', { name: 'Servers', exact: true })).toBeVisible();
    if (serverName) {
      await expect(page.getByRole('heading', { name: serverName, exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('heading', { name: 'No servers found' })).toBeVisible();
    }
  });

  test('opens the server details with resource and player information', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    if (!serverName) return test.skip(true, 'Requires a server on the disposable E2E API');
    await page.goto('/servers');

    await page.getByRole('heading', { name: serverName, exact: true }).click();
    await expect(page.getByRole('tablist', { name: 'Server detail sections' })).toBeVisible();
    await expect(page.getByText('Memory usage', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /players/i })).toBeVisible();
  });

  for (const [initial, action, updated] of [
    ['stopped', 'start', 'running'],
    ['running', 'stop', 'stopped'],
  ] as const) {
    test(`can ${action} a ${initial} server`, async ({ authenticatedPage: page }) => {
      // Exercise the browser's request and refresh flow without starting a real Minecraft server.
      const name = 'e2e-lifecycle';
      let status: 'running' | 'stopped' = initial;
      await page.route('**/api/sse/servers-status**', (route) => route.abort());
      await page.route('**/api/servers', (route) => route.fulfill({
        json: { total: 1, servers: [{ name, status, health: 'none', container: 'mc-e2e-lifecycle', hostname: 'e2e-lifecycle.local' }] },
      }));
      await page.route(`**/api/servers/${name}/${action}`, (route) => {
        status = updated;
        return route.fulfill({ json: { success: true } });
      });
      await page.goto('/servers');

      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
      await expect(card.getByText(new RegExp(`^${initial}$`, 'i'))).toBeVisible();
      const response = page.waitForResponse((res) => (
        new URL(res.url()).pathname === `/api/servers/${name}/${action}` &&
        res.request().method() === 'POST'
      ));
      await card.getByRole('button', { name: new RegExp(`^${action} server$`, 'i') }).click();
      expect((await response).ok()).toBe(true);
      await expect(card.getByText(new RegExp(`^${updated}$`, 'i'))).toBeVisible();
    });
  }

  test('opens and cancels the create server form', async ({ authenticatedPage: page }) => {
    const dialog = await openCreateDialog(page);

    await expect(dialog.getByRole('textbox', { name: 'Server Name' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  });

  test('requires a name to create a server', async ({ authenticatedPage: page }) => {
    const dialog = await openCreateDialog(page);

    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByText('Server name is required')).toBeVisible();
  });
});
