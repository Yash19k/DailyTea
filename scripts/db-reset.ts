/**
 * `pnpm db:reset` — drops every TechPulse table in the LOCAL database and re-applies
 * migrations. Refuses to run against anything that isn't localhost.
 */
import './_env';
import pg from 'pg';
import { runMigrations } from '@techpulse/core/db';

const url = process.env.DATABASE_URL ?? '';
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
})();

if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing to reset non-local database host "${host || '(unset)'}".`);
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('DROP SCHEMA IF EXISTS public CASCADE');
  await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
  await client.query('CREATE SCHEMA public');
  console.log('✔ dropped schemas public + drizzle');
} finally {
  await client.end();
}

await runMigrations(url);
console.log('✔ migrations re-applied');
