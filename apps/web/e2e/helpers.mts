import type { Page } from '@playwright/test';

/** Icons would make the server fetch from Google: answer them in the browser instead. */
export async function stubFavicons(page: Page): Promise<void> {
  await page.route('**/api/favicon**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
    }),
  );
}

/**
 * Opens a page and waits until React has hydrated it (Providers sets `data-hydrated` on
 * <html> after every child effect ran): before that, taps and key presses do nothing.
 */
export async function gotoReady(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('html[data-hydrated="true"]', { state: 'attached' });
}
