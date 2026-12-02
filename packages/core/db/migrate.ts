// CLI: `pnpm db:migrate` — applies migrations to DATABASE_URL_UNPOOLED ?? DATABASE_URL.
import { loadLocalEnv } from '../util/load-env';
import { runMigrations } from './migrator';

loadLocalEnv();

const target = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL) ?? '';
const redacted = target.replace(/\/\/([^:@/]+):[^@/]+@/, '//$1:****@');

try {
  const started = Date.now();
  await runMigrations();
  console.log(`✔ migrations applied to ${redacted} in ${Date.now() - started} ms`);
} catch (err) {
  console.error(`✖ migration failed for ${redacted}`);
  console.error(err);
  process.exitCode = 1;
}
