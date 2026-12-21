import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { E2E_BASE_URL } from '../env';

export const TEST_CREDENTIALS = {
  get valid() {
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    if (!email || !password) {
      throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for the disposable console user.');
    }
    return { email, password };
  },
  invalid: {
    email: 'invalid-user@example.test',
    password: 'wrong-password',
  },
};

export async function performLogin(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/^Email\b/).fill(email);
  await page.getByLabel(/^Password\b/).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
}

type AdminStorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

export const test = base.extend<{ authenticatedPage: Page }, { adminStorageState: AdminStorageState }>({
  adminStorageState: [async ({ browser }, use) => {
    const { email, password } = TEST_CREDENTIALS.valid;
    const context = await browser.newContext({ baseURL: E2E_BASE_URL });
    let storageState: AdminStorageState;
    try {
      const page = await context.newPage();
      await performLogin(page, email, password);
      await expect(page).toHaveURL(/\/dashboard$/);
      storageState = await context.storageState();
    } finally {
      await context.close();
    }
    await use(storageState);
  }, { scope: 'worker' }],

  // Reuse the login session without sharing browser contexts or hitting the sign-in rate limit.
  storageState: ({ adminStorageState }, use) => use(adminStorageState),

  authenticatedPage: ({ page }, use) => use(page),
});

export { expect };
