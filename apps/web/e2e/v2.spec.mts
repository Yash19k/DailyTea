import { expect, test, type Page } from '@playwright/test';
import { gotoReady, stubFavicons } from './helpers.mjs';
import { E2E_HOOKS, E2E_QUIZ, E2E_STORIES, E2E_TRENDS } from './stories.mjs';

/** Phase 8 features (SPEC §11): digest, quiz, trends, notifications, PWA. */

type Captured = { opened: string[]; shared: Array<{ text?: string }> };

test.beforeEach(async ({ page }) => {
  await stubFavicons(page);
  await page.addInitScript(() => {
    const captured: Captured = { opened: [], shared: [] };
    Object.assign(window, { __captured: captured });
    window.open = ((url?: string | URL) => {
      captured.opened.push(String(url));
      return { opener: null } as unknown as Window;
    }) as typeof window.open;
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: { text?: string }) => {
        captured.shared.push(data);
      },
    });
  });
});

const captured = (page: Page) =>
  page.evaluate(() => (window as unknown as { __captured: Captured }).__captured);

async function sentMessage(page: Page, isMobile: boolean): Promise<string> {
  if (isMobile) {
    await expect.poll(async () => (await captured(page)).shared.length).toBe(1);
    return (await captured(page)).shared[0]!.text ?? '';
  }
  await expect.poll(async () => (await captured(page)).opened.length).toBe(1);
  const url = (await captured(page)).opened[0]!;
  return decodeURIComponent(url.slice('https://wa.me/?text='.length));
}

test("the digest page sends today's Top 5 in one tap", async ({ page, isMobile }) => {
  await gotoReady(page, '/digest/today');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Top 5');
  await expect(page.locator('[data-digest-item]')).toHaveCount(4);
  await expect(page.locator('[data-digest-item]').first()).toContainText(E2E_STORIES.dots);

  await page.getByRole('button', { name: 'Send to WhatsApp' }).click();
  const text = await sentMessage(page, isMobile);
  const lines = text.split('\n');
  expect(lines[0]).toMatch(/\/digest\/\d{4}-\d{2}-\d{2}$/);
  expect(lines[1]).toMatch(/^☀️ \*TechPulse · Top 5 for /);
  expect(text).toContain(
    `*1. ${E2E_STORIES.dots}*\n${E2E_HOOKS.dots}\nhttps://techcrunch.com/e2e/`,
  );
  expect(text).toContain(`📈 Trending: ${E2E_TRENDS.map((t) => t.entity).join(' · ')}`);
  expect(text.length).toBeLessThanOrEqual(1500);

  const prompt = page.getByRole('dialog', { name: 'Posted it to the group?' });
  await prompt.getByRole('button', { name: 'Not yet' }).click();
  await expect(prompt).toBeHidden();
});

test('the quiz checks each answer, then shows the score and the leaderboard', async ({
  page,
  isMobile,
}, testInfo) => {
  const nickname = `Quizzer ${testInfo.project.name}`;
  await gotoReady(page, '/quiz');
  for (const [i, q] of E2E_QUIZ.entries()) {
    await expect(page.locator('[data-quiz-question]')).toHaveText(q.question);
    // First and third right, second wrong.
    const choice = i === 1 ? (q.correctIndex + 1) % 4 : q.correctIndex;
    await page.locator(`[data-quiz-option="${choice}"]`).click();
    if (i === 0) {
      const sheet = page.getByRole('dialog', { name: 'What should the group call you?' });
      await sheet.getByLabel('Nickname').fill(nickname);
      await sheet.getByRole('button', { name: 'Save' }).click();
    }
    const feedback = page.locator('[data-quiz-feedback]');
    await expect(feedback).toContainText(i === 1 ? 'Not quite.' : 'Correct!');
    await expect(feedback).toContainText(q.supportingSentence);
    await page.locator('[data-action="next-question"]').click();
  }

  const result = page.locator('[data-quiz-result]');
  await expect(result).toContainText('2/3');
  await expect(page.locator('[data-leaderboard]')).toContainText(nickname);

  await page.locator('[data-action="share-score"]').click();
  expect(await sentMessage(page, isMobile)).toMatch(
    /^I got 2\/3 on this week's TechPulse quiz 🧠 http:\/\/localhost:\d+\/quiz/,
  );

  // One attempt per device: a reload shows the result, not question 1.
  await gotoReady(page, '/quiz');
  await expect(page.locator('[data-quiz-result]')).toContainText('2/3');
});

test('the header links to every section; trends list the rising names', async ({ page }) => {
  await gotoReady(page, '/');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await nav.getByRole('link', { name: 'Trends' }).click();
  await expect(page).toHaveURL(/\/trends$/);
  await expect(nav.getByRole('link', { name: 'Trends' })).toHaveAttribute('aria-current', 'page');
  const trends = page.locator('[data-trend]');
  await expect(trends).toHaveCount(E2E_TRENDS.length);
  await expect(trends.first()).toContainText(E2E_TRENDS[0].entity);

  await nav.getByRole('link', { name: 'Group' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The group' })).toBeVisible();
  await nav.getByRole('link', { name: 'Digest' }).click();
  await expect(page).toHaveURL(/\/digest$/);
  // Nothing scrolls sideways on a phone (the section row scrolls inside itself).
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the bell opens the notification choices', async ({ page }) => {
  await gotoReady(page, '/');
  await page.getByRole('button', { name: 'Notifications and install' }).click();
  const sheet = page.getByRole('dialog', { name: 'Notifications' });
  await expect(sheet.getByLabel(/Daily digest reminder/)).toBeChecked();
  const breaking = sheet.getByLabel(/Breaking news/);
  await expect(breaking).not.toBeChecked();
  await breaking.check();
  await expect(sheet.getByRole('button', { name: 'Security' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Turn on notifications' })).toBeEnabled();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
});

test('the PWA manifest, icons and service worker are served', async ({ request }) => {
  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  const m = (await manifest.json()) as { name: string; display: string; icons: { src: string }[] };
  expect(m.name).toContain('TechPulse');
  expect(m.display).toBe('standalone');
  for (const icon of m.icons) {
    const res = await request.get(icon.src);
    expect(res.headers()['content-type']).toBe('image/png');
  }
  const sw = await request.get('/sw.js');
  expect(sw.headers()['cache-control']).toContain('no-cache');
  expect(await sw.text()).toContain("addEventListener('push'");
});
