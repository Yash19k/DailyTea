import { e2eDatabaseUrl } from './env.mjs';

const BORROWED = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'DB_DRIVER'] as const;

/** Migrate + wipe + seed TEST_DATABASE_URL before the web server starts serving it. */
export default async function globalSetup(): Promise<void> {
  const url = e2eDatabaseUrl();
  // Core reads its env on first use: point it at the test database for the seed, then put
  // the env back (workers inherit it, and the config's guard refuses DATABASE_URL = test DB).
  const saved = BORROWED.map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, { DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, DB_DRIVER: 'pg' });
  try {
    const { seedE2E } = await import('./seed.mjs');
    await seedE2E(url);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
