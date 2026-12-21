import { test, expect } from '../fixtures/auth';

test.describe('Dashboard', () => {
  test('loads server metrics and the overview', async ({ authenticatedPage: page }) => {
    await page.goto('/');

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    const totalServers = page.getByTestId('bento-metric-card').filter({ hasText: 'Total Servers' });
    await expect(totalServers.getByTestId('bento-metric-value')).toHaveText(/^\d+$/);
    await expect(page.getByRole('heading', { name: 'Servers', exact: true })).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Filter servers by status' })
        .or(page.getByText('No servers found. Create your first server to get started.'))
    ).toBeVisible();
  });

  test('shows a loading state until server metrics arrive', async ({ authenticatedPage: page }) => {
    let releaseRequest!: () => void;
    const pending = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    await page.route(/\/api\/servers\?include=summary$/, async (route) => {
      await pending;
      await route.continue();
    });

    const overview = page.getByRole('region', { name: 'Dashboard overview' });
    try {
      await page.goto('/dashboard');
      await expect(overview).toHaveAttribute('aria-busy', 'true');
    } finally {
      releaseRequest();
    }

    await expect(overview.getByText('Total Servers', { exact: true })).toBeVisible();
    await expect(overview).not.toHaveAttribute('aria-busy', 'true');
  });

  test('navigates to the servers page', async ({ authenticatedPage: page }) => {
    await page.goto('/dashboard');

    await page.getByRole('link', { name: 'Servers', exact: true }).click();
    await expect(page).toHaveURL(/\/servers$/);
    await expect(page.getByRole('heading', { name: 'Servers', exact: true })).toBeVisible();
  });

  test('opens the account menu', async ({ authenticatedPage: page }) => {
    await page.goto('/dashboard');

    await page.getByRole('button', { name: 'user menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Logout' })).toBeVisible();
  });

  test('fits the dashboard in a mobile viewport', async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Total Servers', { exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.body.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(20);
  });
});
