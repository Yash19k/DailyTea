/**
 * Scale-to-zero databases (Neon suspends a compute after 5 idle minutes) close every
 * connection when they sleep. A Lambda container frozen in between still holds those
 * sockets in its pool, and when it thaws the next request can be handed a dead client
 * before the pool has noticed ("Connection terminated unexpectedly").
 *
 * `guardStaleClients` wraps `pool.connect` (which `pool.query` and transactions both use):
 * a client that has sat idle for a while is probed with `select 1` first, and a dead one
 * is destroyed and replaced. A fresh or recently used client costs nothing extra.
 */

export interface GuardedClient {
  query(text: string): Promise<unknown>;
  release(err?: Error | boolean): void;
  on?(event: 'error', listener: (err: Error) => void): unknown;
  removeListener?(event: 'error', listener: (err: Error) => void): unknown;
}

type ConnectCallback = (
  err: Error | undefined,
  client?: GuardedClient,
  done?: (err?: Error) => void,
) => void;

export interface GuardablePool {
  connect(cb?: ConnectCallback): Promise<GuardedClient> | void;
  on(event: 'release', listener: (err: Error | undefined, client: GuardedClient) => void): unknown;
}

export const STALE_AFTER_MS = 60_000;
const PROBE_TIMEOUT_MS = 3_000;
const MAX_ATTEMPTS = 4;

async function probe(client: GuardedClient, timeoutMs: number): Promise<void> {
  // A dead connection can also report through the client's 'error' event, which nobody
  // listens to while it is checked out: catch it here instead of crashing the process.
  const onError = () => {};
  client.on?.('error', onError);
  const query = client.query('select 1');
  query.catch(() => {}); // a timed-out probe still settles later
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      query,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('stale connection probe timed out')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    client.removeListener?.('error', onError);
  }
}

export function guardStaleClients(
  pool: GuardablePool,
  opts: { staleAfterMs?: number; probeTimeoutMs?: number } = {},
): void {
  const staleAfterMs = opts.staleAfterMs ?? STALE_AFTER_MS;
  const probeTimeoutMs = opts.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const releasedAt = new WeakMap<GuardedClient, number>();
  pool.on('release', (_err, client) => releasedAt.set(client, Date.now()));

  const connect = pool.connect.bind(pool) as () => Promise<GuardedClient>;
  const checkOut = async (): Promise<GuardedClient> => {
    for (let attempt = 1; ; attempt++) {
      const client = await connect();
      const last = releasedAt.get(client);
      if (last === undefined || Date.now() - last < staleAfterMs || attempt >= MAX_ATTEMPTS)
        return client;
      try {
        await probe(client, probeTimeoutMs);
        return client;
      } catch (err) {
        // Releasing with an error makes the pool destroy the client instead of reusing it.
        client.release(err instanceof Error ? err : new Error(String(err)));
      }
    }
  };

  pool.connect = ((cb?: ConnectCallback) => {
    if (typeof cb !== 'function') return checkOut();
    checkOut().then(
      (client) => cb(undefined, client, (err?: Error) => client.release(err)),
      (err: unknown) => cb(err instanceof Error ? err : new Error(String(err))),
    );
    return undefined;
  }) as GuardablePool['connect'];
}
