import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * The e2e run uses TEST_DATABASE_URL (it wipes and seeds it), with the same guards as the
 * DB integration tests: local only, never the dev database.
 */
export function e2eDatabaseUrl(): string {
  const root = path.resolve(import.meta.dirname, '../../..');
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const url = process.env.TEST_DATABASE_URL || '';
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example); run `pnpm db:up`.');
  const host = new URL(url).hostname;
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`TEST_DATABASE_URL points at ${host}; e2e tests only run on a local DB.`);
  }
  if (url === process.env.DATABASE_URL || url === process.env.DATABASE_URL_UNPOOLED) {
    throw new Error('TEST_DATABASE_URL must differ from DATABASE_URL: e2e tests wipe it.');
  }
  return url;
}
