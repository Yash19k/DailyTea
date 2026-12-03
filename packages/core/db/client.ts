import { Pool as NeonPool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { getEnv } from '../env';
import { getLogger } from '../util/logger';
import { RDS_CA_BUNDLE } from './rds-ca';
import * as schema from './schema';
import { guardStaleClients, type GuardablePool } from './stale';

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
const holder = globalThis as unknown as { __dailyteaDb?: DbState };

export function resolveDriver(url: string, preference: 'auto' | 'pg' | 'neon'): 'pg' | 'neon' {
  if (preference !== 'auto') return preference;
  try {
    return new URL(url).hostname.endsWith('.neon.tech') ? 'neon' : 'pg';
  } catch {
    return 'pg';
  }
}

/**
 * node-postgres options for a connection string. Amazon RDS forces TLS and signs its
 * certificates with AWS's own roots, so RDS hosts verify against the bundled CA list.
 * pg lets `sslmode` in the URL override the `ssl` option, so it is dropped for RDS hosts.
 * Other hosts keep their URL as is (Neon/Supabase put `sslmode=require` in it; local
 * Docker has no TLS).
 */
export function connectionOptions(url: string): {
  connectionString: string;
  ssl?: pg.ClientConfig['ssl'];
} {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { connectionString: url };
  }
  if (!parsed.hostname.endsWith('.rds.amazonaws.com')) return { connectionString: url };
  for (const key of ['sslmode', 'ssl', 'sslrootcert', 'uselibpqcompat'])
    parsed.searchParams.delete(key);
  return {
    connectionString: parsed.toString(),
    ssl: { ca: RDS_CA_BUNDLE, rejectUnauthorized: true },
  };
}

export function getDb(): Db {
  if (holder.__dailyteaDb) return holder.__dailyteaDb.db;
  const env = getEnv();
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example)');
  const driver = resolveDriver(url, env.DB_DRIVER);
  const log = getLogger('db');
  const poolOptions = {
    ...connectionOptions(url),
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };

  let state: DbState;
  if (driver === 'neon') {
    const pool = new NeonPool(poolOptions);
    pool.on('error', (err: Error) => log.warn({ err }, 'idle neon client error'));
    guardStaleClients(pool as unknown as GuardablePool);
    state = { pool, driver, db: drizzleNeon({ client: pool, schema }) as unknown as Db };
  } else {
    const pool = new pg.Pool({ ...poolOptions, allowExitOnIdle: true });
    pool.on('error', (err) => log.warn({ err }, 'idle pg client error'));
    guardStaleClients(pool as unknown as GuardablePool);
    state = { pool, driver, db: drizzlePg({ client: pool, schema }) };
  }
  holder.__dailyteaDb = state;
  return state.db;
}

export function dbDriver(): 'pg' | 'neon' | undefined {
  return holder.__dailyteaDb?.driver;
}

/** Ends the pool (scripts, tests). Safe to call when no pool exists. */
export async function closeDb(): Promise<void> {
  const state = holder.__dailyteaDb;
  if (!state) return;
  holder.__dailyteaDb = undefined;
  await state.pool.end();
}
