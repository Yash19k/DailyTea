import { runMigrations } from '../db/migrator';

/** Vitest globalSetup for integration tests: bring the test DB schema up to date. */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  await runMigrations(url);
}
