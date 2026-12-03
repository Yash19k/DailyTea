import { defineConfig, devices } from '@playwright/test';
import { e2eDatabaseUrl } from './e2e/env.mjs';

/**
 * E2E (SPEC §14): a production build served against a seeded TEST_DATABASE_URL, LLM mocked.
 * Uses the installed Google Chrome; set PW_CHANNEL= (empty) to use Playwright's bundled
 * Chromium instead (`pnpm exec playwright install chromium`).
 */
const PORT = 3100;
const testUrl = e2eDatabaseUrl();
const channel = process.env.PW_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.mts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    ...(channel ? { channel } : {}),
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: `pnpm exec next build && pnpm exec next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      DATABASE_URL: testUrl,
      DATABASE_URL_UNPOOLED: testUrl,
      DB_DRIVER: 'pg',
      LLM_PROVIDER: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      SITE_URL: `http://localhost:${PORT}`,
      SHARE_LINK_TARGET: 'original',
      LOG_LEVEL: 'warn',
    },
  },
});
