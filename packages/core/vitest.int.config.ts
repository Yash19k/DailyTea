import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * DB integration tests (`*.int.test.ts`) against TEST_DATABASE_URL. They TRUNCATE
 * tables, so this refuses to run against the dev DB or a non-local host.
 */
for (const name of ['.env.local', '.env']) {
  const file = fileURLToPath(new URL(`../../${name}`, import.meta.url)); // repo root
  if (existsSync(file)) process.loadEnvFile(file);
}
const testUrl = process.env.TEST_DATABASE_URL || '';
if (!testUrl) {
  throw new Error(
    'TEST_DATABASE_URL is not set (see .env.example). Start the local DB with `pnpm db:up`.',
  );
}
const host = new URL(testUrl).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host) && process.env.ALLOW_REMOTE_TEST_DB !== '1') {
  throw new Error(`TEST_DATABASE_URL points at ${host}; integration tests only run on a local DB.`);
}
if (testUrl === process.env.DATABASE_URL || testUrl === process.env.DATABASE_URL_UNPOOLED) {
  throw new Error(
    'TEST_DATABASE_URL must differ from DATABASE_URL: integration tests wipe tables.',
  );
}

export default defineConfig({
  test: {
    include: ['**/*.int.test.ts'],
    exclude: ['node_modules/**'],
    environment: 'node',
    globalSetup: ['./test/int-setup.ts'],
    fileParallelism: false, // all files share one database
    testTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: testUrl,
      DATABASE_URL_UNPOOLED: testUrl,
      DB_DRIVER: 'pg',
      // Tests never call real LLM APIs, and don't depend on locally tuned values.
      LLM_PROVIDER: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      LLM_DAILY_CALL_CAP: '800',
      CLUSTER_HIGH: '0.86',
      CLUSTER_LOW: '0.78',
      BREAKING_THRESHOLD: '97',
      BLUESKY_HANDLE: '',
      BLUESKY_APP_PASSWORD: '',
      SITE_URL: 'https://techpulse.test',
      SHARE_LINK_TARGET: 'original',
      // Push tests set keys themselves; nothing else may reach a push service.
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
    },
  },
});
