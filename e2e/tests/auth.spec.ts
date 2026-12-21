import { test, expect } from '@playwright/test';
import { TEST_CREDENTIALS, performLogin } from '../fixtures/auth';

test.describe('Authentication', () => {
  test('shows the email sign-in form and sign-up link', async ({ page }) => {
    await page.goto('/login');

    await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
    await expect(page.getByLabel('Email')).toHaveAttribute('type', 'email');
    await expect(page.getByLabel(/^Password/)).toHaveAttribute('type', 'password');
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeEnabled();
    await expect(page.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/signup');
  });

  test('signs in, retains the session after reload, and signs out', async ({ page }) => {
    const { email, password } = TEST_CREDENTIALS.valid;
    await performLogin(page, email, password);

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole('button', { name: 'user menu' }).click();
    await page.getByRole('menuitem', { name: 'Logout' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?from=%2Fdashboard$/);
  });

  test('rejects invalid credentials', async ({ page }) => {
    const { email, password } = TEST_CREDENTIALS.invalid;
    await performLogin(page, email, password);

    const panel = page.getByRole('region', { name: 'Sign in' });
    await expect(panel.getByRole('alert')).toHaveText(/invalid email or password/i);
    await expect(page).toHaveURL(/\/login$/);
  });

  test('requires an email address', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/^Password/).fill('test-password');
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.locator('input[type="email"]:invalid')).toBeFocused();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('requires a password', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(TEST_CREDENTIALS.invalid.email);
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.locator('input[type="password"]:invalid')).toBeFocused();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('disables the form while signing in', async ({ page }) => {
    let finishRequest!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishRequest = resolve;
    });
    await page.route('**/api/auth/sign-in/email', async (route) => {
      await pending;
      await route.fulfill({ status: 401, json: { message: 'Invalid email or password' } });
    });

    try {
      const { email, password } = TEST_CREDENTIALS.invalid;
      await performLogin(page, email, password);
      await expect(page.getByRole('button', { name: 'Signing in...' })).toBeDisabled();
      await expect(page.getByLabel('Email')).toBeDisabled();
      await expect(page.getByLabel(/^Password/)).toBeDisabled();
    } finally {
      finishRequest();
    }

    await expect(page.getByRole('button', { name: 'Sign In' })).toBeEnabled();
  });

  test('redirects an unauthenticated request to login with the original path', async ({ page }) => {
    await page.goto('/servers');

    await expect(page).toHaveURL(/\/login\?from=%2Fservers$/);
  });

});
