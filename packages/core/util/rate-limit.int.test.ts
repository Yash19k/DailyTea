import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { rateLimits } from '../db/schema';
import { resetDb } from '../test/db';
import { RateLimitError } from './errors';
import { consumeRateLimit, pruneRateLimits } from './rate-limit';

const NOW = new Date('2026-12-03T06:00:00Z'); // 11:30 IST
const NEXT_DAY = new Date('2026-12-03T18:30:00Z'); // 00:00 IST on 4 Dec

beforeEach(resetDb);
afterAll(closeDb);

describe('consumeRateLimit', () => {
  it('counts hits per key and window, then refuses with Retry-After', async () => {
    const rule = { limit: 2, window: 'ist-day' as const };
    expect(await consumeRateLimit('k', rule, NOW)).toEqual({
      count: 1,
      remaining: 1,
      resetAt: NEXT_DAY,
    });
    expect(await consumeRateLimit('k', rule, NOW)).toMatchObject({ count: 2, remaining: 0 });
    const err = await consumeRateLimit('k', rule, NOW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).retryAfterSec).toBe(12.5 * 3600); // until midnight IST

    expect((await consumeRateLimit('other', rule, NOW)).count).toBe(1);
    expect((await consumeRateLimit('k', rule, NEXT_DAY)).count).toBe(1);
  });

  it('supports short fixed windows', async () => {
    const rule = { limit: 1, window: { ms: 60_000 } };
    await consumeRateLimit('burst', rule, new Date('2026-12-03T06:00:10Z'));
    await expect(
      consumeRateLimit('burst', rule, new Date('2026-12-03T06:00:50Z')),
    ).rejects.toMatchObject({ retryAfterSec: 10 });
    await consumeRateLimit('burst', rule, new Date('2026-12-03T06:01:00Z'));
  });
});

describe('pruneRateLimits', () => {
  it('deletes windows that started before the cut-off', async () => {
    const rule = { limit: 5, window: 'ist-day' as const };
    await consumeRateLimit('a', rule, NOW);
    await consumeRateLimit('b', rule, NOW);
    await consumeRateLimit('a', rule, NEXT_DAY);
    expect(await pruneRateLimits(NEXT_DAY)).toBe(2);
    expect(await getDb().select().from(rateLimits)).toHaveLength(1);
  });
});
