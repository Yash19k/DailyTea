import { expect, test } from '@playwright/test';
import { E2E_ADMIN_TOKEN } from './env.mjs';
import { gotoReady, stubFavicons } from './helpers.mjs';

/**
 * /admin (SPEC §11.7). Read-only on purpose: saving weights or pressing a run button
 * would re-rank the seeded stories or start real jobs under the other specs.
 */

test.beforeEach(async ({ page }) => {
  await stubFavicons(page);
});

test('admin needs the token, then shows every panel', async ({ page, request }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.waitForSelector('html[data-hydrated="true"]', { state: 'attached' });

  await page.getByLabel('Admin token').fill('not-the-token');
  await page.getByRole('button', { name: 'Log in' }).click();
  // Scoped: Next.js's route announcer is an alert too.
  await expect(page.locator('form').getByRole('alert')).toHaveText('That token isn’t right.');

  await page.getByLabel('Admin token').fill(E2E_ADMIN_TOKEN);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible();

  // Sources, LLM usage, jobs, bot.
  await expect(page.locator('[data-source="e2e-wire"]')).toContainText('E2E Wire');
  await expect(page.locator('[data-llm-feature="summary"]')).toBeVisible();
  for (const label of ['Run ingest now', 'Rebuild Top 5', 'Rebuild digest', 'Regenerate quiz']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible();
  }
  await expect(page.locator('#bot')).toContainText('ENABLE_WA_BOT=false');

  // The API agrees with the cookie, and refuses without it.
  const status = await page.request.get('/api/admin/status');
  expect(status.ok()).toBe(true);
  expect((await request.get('/api/admin/status')).status()).toBe(401);
});

test('weight sliders preview the top 10 without saving', async ({ page }) => {
  await page.request.post('/api/admin/login', { data: { token: E2E_ADMIN_TOKEN } });
  await gotoReady(page, '/admin');
  const preview = page.locator('[data-ranking-preview] li');
  await expect(preview).toHaveCount(4);

  const coverage = page.getByRole('slider', { name: /Coverage/ });
  await coverage.focus();
  await page.keyboard.press('End'); // 5.00
  await expect(page.locator('[data-weight="coverage"]')).toHaveText('5.00 (saved 1.20)');
  await expect(page.getByRole('button', { name: 'Save weights' })).toBeEnabled();
  await expect(page.getByText(/Top 10 of \d+ stories under these weights/)).toBeVisible();

  await page.getByRole('button', { name: 'Undo changes' }).click();
  await expect(page.getByRole('button', { name: 'Save weights' })).toBeDisabled();
});

test('purge reports what it removed; logout ends the session', async ({ page }) => {
  await page.request.post('/api/admin/login', { data: { token: E2E_ADMIN_TOKEN } });
  await gotoReady(page, '/admin');
  await page.locator('#purge').getByLabel('Nickname').fill('Nobody Here');
  page.once('dialog', (d) => void d.accept());
  await page.locator('#purge').getByRole('button', { name: 'Purge' }).click();
  await expect(page.getByText('Removed 0 reactions and 0 shares.')).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
});
