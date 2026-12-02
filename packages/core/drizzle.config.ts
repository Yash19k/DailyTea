import { defineConfig } from 'drizzle-kit';
import { loadLocalEnv } from './util/load-env';

loadLocalEnv();

export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema.ts',
  out: './db/migrations',
  // Migrations need a direct (non-pooled) connection: PgBouncer transaction mode breaks DDL sessions.
  dbCredentials: { url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '' },
  strict: true,
  verbose: true,
});
