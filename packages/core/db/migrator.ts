import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { connectionOptions } from './client';

export const MIGRATIONS_FOLDER = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * Applies pending SQL migrations over a single direct connection.
 * Prefer DATABASE_URL_UNPOOLED: PgBouncer (Neon/Supabase pooled URLs) runs in
 * transaction mode, which is unsafe for multi-statement DDL sessions.
 */
export async function runMigrations(url?: string): Promise<void> {
  // `||` (not `??`): an empty `KEY=` in .env files means unset.
  const connectionString = url || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set');
  const client = new pg.Client(connectionOptions(connectionString));
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}
