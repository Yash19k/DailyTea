import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { guardStaleClients, type GuardablePool, type GuardedClient } from './stale';

/** A pool that hands out the given clients in order and reports releases like pg-pool. */
function fakePool(clients: GuardedClient[]) {
  const events = new EventEmitter();
  const queue = [...clients];
  const pool = {
    connect: vi.fn(async () => {
      const client = queue.shift();
      if (!client) throw new Error('pool exhausted');
      return client;
    }),
    on: (event: 'release', listener: (err: Error | undefined, c: GuardedClient) => void) =>
      events.on(event, listener),
  };
  const release = (client: GuardedClient, err?: Error) => events.emit('release', err, client);
  return { pool: pool as unknown as GuardablePool & { connect: typeof pool.connect }, release };
}

function client(alive: boolean | 'hang'): GuardedClient & { released: unknown[] } {
  const c = {
    released: [] as unknown[],
    query: vi.fn(() =>
      alive === 'hang'
        ? new Promise(() => {})
        : alive
          ? Promise.resolve({ rows: [] })
          : Promise.reject(new Error('Connection terminated unexpectedly')),
    ),
    release: (err?: Error | boolean) => void c.released.push(err),
  };
  return c;
}

describe('guardStaleClients', () => {
  it('hands out new and recently used clients without probing them', async () => {
    const fresh = client(true);
    const { pool, release } = fakePool([fresh, fresh]);
    guardStaleClients(pool, { staleAfterMs: 60_000 });
    expect(await pool.connect()).toBe(fresh);
    release(fresh);
    expect(await pool.connect()).toBe(fresh);
    expect(fresh.query).not.toHaveBeenCalled();
  });

  it('replaces a client that died while idle', async () => {
    const dead = client(false);
    const next = client(true);
    const { pool, release } = fakePool([dead, next]);
    release(dead); // it was used and released before
    guardStaleClients(pool, { staleAfterMs: 0 });
    release(dead);
    const got = await pool.connect();
    expect(got).toBe(next);
    expect(dead.released[0]).toBeInstanceOf(Error);
  });

  it('gives up on a probe that hangs', async () => {
    const hung = client('hang');
    const next = client(true);
    const { pool, release } = fakePool([hung, next]);
    guardStaleClients(pool, { staleAfterMs: 0, probeTimeoutMs: 20 });
    release(hung);
    expect(await pool.connect()).toBe(next);
    expect(String(hung.released[0])).toMatch(/timed out/);
  });

  it('keeps the callback form pool.query uses', async () => {
    const dead = client(false);
    const next = client(true);
    const { pool, release } = fakePool([dead, next]);
    guardStaleClients(pool, { staleAfterMs: 0 });
    release(dead);
    const got = await new Promise<GuardedClient | undefined>((resolve, reject) => {
      pool.connect((err, c, done) => {
        if (err) return reject(err);
        done?.();
        resolve(c);
      });
    });
    expect(got).toBe(next);
    expect(next.released).toEqual([undefined]);
  });
});
