import { expect, test, type Page } from '@playwright/test';
import { gotoReady, stubFavicons } from './helpers.mjs';
import { E2E_DOTS_TLDR, E2E_HOOKS, E2E_STORIES } from './stories.mjs';

/** What the page tried to open: wa.me URLs (window.open) and Web Share calls. */
type Captured = { opened: string[]; shared: Array<{ text?: string }> };

test.beforeEach(async ({ page }) => {
  await stubFavicons(page);
  // Record instead of leaving the page for WhatsApp or the phone's share sheet.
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

/** The message WhatsApp would receive: the share sheet's text on phones, else the wa.me URL's. */
async function sentMessage(page: Page, isMobile: boolean): Promise<string> {
  if (isMobile) {
    await expect.poll(async () => (await captured(page)).shared.length).toBe(1);
    return (await captured(page)).shared[0]!.text ?? '';
  }
  await expect.poll(async () => (await captured(page)).opened.length).toBe(1);
  const url = (await captured(page)).opened[0]!;
  expect(url.startsWith('https://wa.me/?text=')).toBe(true);
  return decodeURIComponent(url.slice('https://wa.me/?text='.length));
}

const top5 = (page: Page) => page.getByRole('region', { name: 'Top 5 to share today' });
const feedCard = (page: Page, title: string) =>
  page.locator('#feed [data-story-card]').filter({ hasText: title });

async function storyId(page: Page, title: string): Promise<string> {
  const href = await page.getByRole('link', { name: title }).first().getAttribute('href');
  return href!.split('/').pop()!;
}

test('one tap on "Send to WhatsApp" opens WhatsApp with the formatted message', async ({
  page,
  isMobile,
}, testInfo) => {
  await gotoReady(page, '/');
  const first = top5(page).getByRole('listitem').first();
  await expect(first).toContainText(E2E_STORIES.dots);
  const id = await storyId(page, E2E_STORIES.dots);

  await first.getByRole('button', { name: 'Send to WhatsApp' }).click();
  expect(await sentMessage(page, isMobile)).toBe(
    [
      `🔥 *${E2E_STORIES.dots}*`,
      E2E_HOOKS.dots,
      '',
      `• ${E2E_DOTS_TLDR.bullets[0]}`,
      `• ${E2E_DOTS_TLDR.bullets[1]}`,
      '',
      `🔗 https://techcrunch.com/e2e/${id.slice(0, 8)}`,
      '_3 sources covering this · via TechPulse_',
    ].join('\n'),
  );

  // "Posted it to the group?" → Yes → nickname (asked once) → "Shared by".
  const nickname = `Riya ${testInfo.project.name}`;
  const prompt = page.getByRole('dialog', { name: 'Posted it to the group?' });
  await prompt.getByRole('button', { name: 'Yes' }).click();
  const sheet = page.getByRole('dialog', { name: 'What should the group call you?' });
  await sheet.getByLabel('Nickname').fill(nickname);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`Marked as shared by ${nickname}`)).toBeVisible();
  await expect(first).toContainText(`Shared by ${nickname}`);

  const story = (await (await page.request.get(`/api/story/${id}`)).json()) as {
    lastShared: { nickname: string } | null;
  };
  expect(story.lastShared?.nickname).toBe(nickname);
});

test('"Not yet" closes the prompt without recording a share', async ({ page, isMobile }) => {
  await gotoReady(page, '/');
  const card = feedCard(page, E2E_STORIES.graviton);
  await card.getByRole('button', { name: 'Send to WhatsApp' }).click();
  const text = await sentMessage(page, isMobile);
  // No cached TL;DR for this story: headline, hook and link only.
  expect(text.split('\n')).toEqual([
    `🔥 *${E2E_STORIES.graviton}*`,
    E2E_HOOKS.graviton,
    '',
    expect.stringMatching(/^🔗 https:\/\/aws\.amazon\.com\/e2e\//),
    '_1 source covering this · via TechPulse_',
  ]);
  const prompt = page.getByRole('dialog', { name: 'Posted it to the group?' });
  await prompt.getByRole('button', { name: 'Not yet' }).click();
  await expect(prompt).toBeHidden();
  const id = await storyId(page, E2E_STORIES.graviton);
  const story = (await (await page.request.get(`/api/story/${id}`)).json()) as {
    lastShared: unknown;
  };
  expect(story.lastShared).toBeNull();
});

test('Summarize shows the TL;DR, and other tabs are generated on demand', async ({ page }) => {
  await gotoReady(page, '/');
  const card = feedCard(page, E2E_STORIES.dots);
  await card.getByRole('button', { name: 'Summarize' }).click();
  const panel = card.getByRole('tabpanel');
  for (const bullet of E2E_DOTS_TLDR.bullets) await expect(panel).toContainText(bullet);
  await expect(panel).toContainText(`Bottom line: ${E2E_DOTS_TLDR.bottomLine}`);
  await expect(panel).toContainText('AI summary · can contain mistakes · read the original');

  // Not cached: the (mock) LLM writes it now.
  await card.getByRole('tab', { name: 'Simple' }).click();
  await expect(card.getByRole('tab', { name: 'Simple' })).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByRole('tabpanel')).toContainText('This is a mock explanation');
});

test('the story page shows the cached TL;DR without a tap', async ({ page }) => {
  await gotoReady(page, '/');
  await feedCard(page, E2E_STORIES.dots).getByRole('link', { name: E2E_STORIES.dots }).click();
  await expect(page).toHaveURL(/\/story\/[0-9a-f-]{36}$/);
  const summary = page.getByRole('region', { name: 'AI summary' });
  await expect(summary.getByRole('tabpanel')).toContainText(E2E_DOTS_TLDR.bullets[0]);

  await summary.getByRole('tab', { name: 'Why it matters' }).click();
  await expect(summary.getByRole('tabpanel')).toContainText('For developers and students');
});

test('Copy puts the message on the clipboard', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'clipboard permissions are a desktop Chrome feature');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await gotoReady(page, '/');
  await feedCard(page, E2E_STORIES.breach).getByRole('button', { name: 'Copy message' }).click();
  await expect(page.getByText('Message copied. Paste it in the group.')).toBeVisible();
  // Windows' clipboard hands text back with CRLF line endings.
  const text = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  expect(text.split('\n').slice(0, 2)).toEqual([`🔥 *${E2E_STORIES.breach}*`, E2E_HOOKS.breach]);
});

test('keyboard: s summarizes and w shares the focused story', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop shortcuts');
  await gotoReady(page, '/');
  const card = feedCard(page, E2E_STORIES.dots);
  await card.getByRole('link', { name: E2E_STORIES.dots }).focus();
  await page.keyboard.press('s');
  await expect(card.getByRole('tabpanel')).toContainText(E2E_DOTS_TLDR.bullets[0]);
  await card.getByRole('link', { name: E2E_STORIES.dots }).focus();
  await page.keyboard.press('w');
  expect(await sentMessage(page, false)).toContain(`🔥 *${E2E_STORIES.dots}*`);
});
