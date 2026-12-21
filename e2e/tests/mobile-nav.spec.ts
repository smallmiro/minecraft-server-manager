import { test, expect } from '../fixtures/auth';

test.describe('Mobile navigation drawer', () => {
  test('does not leave a backdrop overlay blocking taps after navigation (#476)', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');

    await page.getByLabel('open menu').click();
    await expect(page.locator('.MuiBackdrop-root')).toBeVisible();

    await page.locator('.MuiDrawer-root').getByRole('link', { name: 'Servers' }).click();
    await expect(page).toHaveURL(/\/servers$/);
    await expect(page.locator('.MuiBackdrop-root')).toHaveCount(0);

    await page.getByLabel('open menu').click();
    await expect(
      page.locator('.MuiDrawer-root').getByRole('link', { name: 'Dashboard' })
    ).toBeVisible();
  });
});
