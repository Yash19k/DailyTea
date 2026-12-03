import { expect, test, type Page } from '@playwright/test';
import { gotoReady, stubFavicons } from './helpers.mjs';
import { E2E_STORIES } from './stories.mjs';

test.beforeEach(async ({ page }) => {
  await stubFavicons(page);
});

const feed = (page: Page) => page.locator('#feed');
const card = (page: Page, title: string) =>
  feed(page).locator('[data-story-card]').filter({ hasText: title });

test('the home page loads with Top 5 and the feed', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Top 5 to share today' })).toBeVisible();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(4);
  // Hot sort: the 98 story first.
  await expect(feed(page).locator('[data-story-card]').first()).toContainText(E2E_STORIES.dots);
  await expect(card(page, E2E_STORIES.dots)).toContainText('Covered by 3 sources');
  await expect(
    card(page, E2E_STORIES.dots).getByRole('meter', { name: 'Hot score' }),
  ).toHaveAttribute('aria-valuenow', '98');
});

test('category tabs filter the feed', async ({ page }) => {
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Categories' });
  await tabs.getByRole('link', { name: 'Security' }).click();
  await expect(page).toHaveURL(/\?category=security$/);
  await expect(card(page, E2E_STORIES.breach)).toBeVisible();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(1);
  await expect(tabs.getByRole('link', { name: 'Security' })).toHaveAttribute(
    'aria-current',
    'true',
  );

  await tabs.getByRole('link', { name: 'Research' }).click();
  await expect(page).toHaveURL(/\?category=research$/);
  await expect(card(page, E2E_STORIES.model)).toBeVisible();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(1);

  await page.goBack();
  await expect(page).toHaveURL(/\?category=security$/);
  await expect(card(page, E2E_STORIES.breach)).toBeVisible();

  await tabs.getByRole('link', { name: 'All' }).click();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(4);
});

test('sort and window controls change the order and the range', async ({ page }) => {
  await page.goto('/?window=6h');
  // Only the 3 h and 5 h old stories broke in the last 6 hours.
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(2);
  await page.getByRole('group', { name: 'Time window' }).getByRole('link', { name: '24h' }).click();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(4);
  await page
    .getByRole('group', { name: 'Sort by' })
    .getByRole('link', { name: 'Most covered' })
    .click();
  await expect(page).toHaveURL(/sort=covered/);
  await expect(feed(page).locator('[data-story-card]').nth(1)).toContainText(E2E_STORIES.breach);
});

test('search finds stories and can be cleared', async ({ page }) => {
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Search stories' });
  await search.fill('breach');
  await search.press('Enter');
  await expect(page).toHaveURL(/\?q=breach$/);
  await expect(card(page, E2E_STORIES.breach)).toBeVisible();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(1);
  await feed(page).getByRole('link', { name: 'Clear' }).click();
  await expect(feed(page).locator('[data-story-card]')).toHaveCount(4);
  await expect(search).toHaveValue('');
});

test('a story page lists every covering outlet', async ({ page }) => {
  await page.goto('/');
  await card(page, E2E_STORIES.dots).getByRole('link', { name: E2E_STORIES.dots }).click();
  await expect(page).toHaveURL(/\/story\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(E2E_STORIES.dots);
  const coverage = page.getByRole('region', { name: /Coverage/ });
  await expect(coverage.getByRole('listitem')).toHaveCount(3);
  for (const outlet of ['TechCrunch', 'The Verge', 'Engadget']) {
    await expect(coverage).toContainText(outlet);
  }
  await expect(page.getByRole('link', { name: /Read on TechCrunch/ })).toHaveAttribute(
    'href',
    /^https:\/\/techcrunch\.com\//,
  );
});

test('unknown stories answer 404', async ({ page }) => {
  const res = await page.goto('/story/00000000-0000-4000-8000-000000000000');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
});

test('keyboard: j moves between stories, / focuses search', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop shortcuts');
  await gotoReady(page, '/');
  await page.keyboard.press('j');
  await expect(page.locator('[data-card-link]').first()).toBeFocused();
  await page.keyboard.press('j');
  await expect(page.locator('[data-card-link]').nth(1)).toBeFocused();
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search stories' })).toBeFocused();
});

test('phones cannot pan the page sideways', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout');
  await gotoReady(page, '/');
  // Hidden text inside the Top 5 scroller once widened the page to ~1,200 px; Chrome
  // then grew the layout viewport as soon as the page scrolled.
  await page.evaluate(() => window.scrollTo(0, 400));
  const width = page.viewportSize()!.width;
  expect(
    await page.evaluate(() => ({
      inner: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
    })),
  ).toEqual({ inner: width, scroll: width });
});
