import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';

/** Empties every app table (integration tests only; the config refuses non-test DBs). */
export async function resetDb(): Promise<void> {
  const db = getDb();
  const { rows } = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  if (rows.length === 0) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(', ');
  await db.execute(sql.raw(`truncate table ${list} restart identity cascade`));
}
