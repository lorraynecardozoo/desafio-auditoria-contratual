import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'Demo@2025!';

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('current-user')).toBeVisible();
}

export async function openFinding(page: Page, ruleCode: string) {
  await page.goto(`/?ruleCode=${ruleCode}`);
  const row = page.getByTestId('finding-row').first();
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: 'Ver exceção' }).click();
  await expect(page.getByTestId('finding-title')).toBeVisible();
}
