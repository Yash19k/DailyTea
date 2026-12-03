import type { Socket } from 'node:net';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { guardStaleClients, type GuardablePool } from './stale';

const url = process.env.DATABASE_URL!;
const pools: pg.Pool[] = [];

afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.end().catch(() => {})));
});

type WithSocket = { connection: { stream: Socket } };

/**
 * Recreates a Lambda container frozen while the database slept: the pool's idle client
 * doesn't read its socket while the server closes the connection, so the pool can't
 * notice, and the dead client is handed out again when the container thaws.
 */
async function poolWithFrozenDeadClient(guard: boolean): Promise<{ pool: pg.Pool; pid: number }> {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  pools.push(pool);
  pool.on('error', () => {});
  if (guard) guardStaleClients(pool as unknown as GuardablePool, { staleAfterMs: 0 });

  const client = await pool.connect();
  const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
  client.release();
  const socket = (client as unknown as WithSocket).connection.stream;
  socket.pause(); // "frozen"

  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query('select pg_terminate_backend($1)', [rows[0]!.pid]);
  await admin.end();
  await new Promise((r) => setTimeout(r, 100));

  // "Thawed": the socket's buffered data arrives on a later turn of the event loop, as I/O does.
  pool.once('acquire', (c) =>
    setImmediate(() => (c as unknown as WithSocket).connection.stream.resume()),
  );
  return { pool, pid: rows[0]!.pid };
}

describe('guardStaleClients on a real pool', () => {
  it('without the guard, the thawed pool fails its first query', async () => {
    const { pool } = await poolWithFrozenDeadClient(false);
    await expect(pool.query('select 1')).rejects.toThrow();
  });

  it('with the guard, it replaces the dead client and the query succeeds', async () => {
    const { pool, pid } = await poolWithFrozenDeadClient(true);
    const again = await pool.query<{ pid: number }>('select pg_backend_pid() as pid');
    expect(again.rows[0]!.pid).not.toBe(pid);

    // Transactions check out clients the same way.
    const tx = await pool.connect();
    await tx.query('begin');
    await tx.query('commit');
    tx.release();
  });
});
