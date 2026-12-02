import { Pool as NeonPool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { getEnv } from '../env';
import { getLogger } from '../util/logger';
import * as schema from './schema';

/**
 * One drizzle instance per process. Neon hosts use Neon's serverless driver (WebSocket
 * Pool, pg-compatible, Node ≥22 has a global WebSocket); anything else (local Docker,
 * Supabase pooler) uses node-postgres. Both expose the same pg result shape, so the
 * Neon instance is typed as NodePgDatabase.
 */
export type Db = NodePgDatabase<typeof schema>;
type AnyPool = pg.Pool | NeonPool;

interface DbState {
  db: Db;
  pool: AnyPool;
  driver: 'pg' | 'neon';
}

// Survives Next.js dev hot reloads, so we don't leak a pool per reload.
const holder = globalThis as unknown as { __techpulseDb?: DbState };

export function resolveDriver(url: string, preference: 'auto' | 'pg' | 'neon'): 'pg' | 'neon' {
  if (preference !== 'auto') return preference;
  try {
    return new URL(url).hostname.endsWith('.neon.tech') ? 'neon' : 'pg';
  } catch {
    return 'pg';
  }
}

export function getDb(): Db {
  if (holder.__techpulseDb) return holder.__techpulseDb.db;
  const env = getEnv();
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example)');
  const driver = resolveDriver(url, env.DB_DRIVER);
  const log = getLogger('db');
  const poolOptions = {
    connectionString: url,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };

  let state: DbState;
  if (driver === 'neon') {
    const pool = new NeonPool(poolOptions);
    pool.on('error', (err: Error) => log.warn({ err }, 'idle neon client error'));
    state = { pool, driver, db: drizzleNeon({ client: pool, schema }) as unknown as Db };
  } else {
    const pool = new pg.Pool({ ...poolOptions, allowExitOnIdle: true });
    pool.on('error', (err) => log.warn({ err }, 'idle pg client error'));
    state = { pool, driver, db: drizzlePg({ client: pool, schema }) };
  }
  holder.__techpulseDb = state;
  return state.db;
}

export function dbDriver(): 'pg' | 'neon' | undefined {
  return holder.__techpulseDb?.driver;
}

/** Ends the pool (scripts, tests). Safe to call when no pool exists. */
export async function closeDb(): Promise<void> {
  const state = holder.__techpulseDb;
  if (!state) return;
  holder.__techpulseDb = undefined;
  await state.pool.end();
}
