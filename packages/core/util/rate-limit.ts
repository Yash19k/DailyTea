import { lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { rateLimits } from '../db/schema';
import { addDays, istDateString, startOfZonedDay } from '../shared/time';
import { RateLimitError } from './errors';

/**
 * Postgres fixed-window rate limiting (SPEC §8.4): one row per (key, window start), bumped
 * with an upsert, so it works the same across Lambda, Amplify and local processes.
 */

export type RateWindow = 'ist-day' | { ms: number };

export interface RateRule {
  limit: number;
  window: RateWindow;
}

export interface RateState {
  count: number;
  remaining: number;
  resetAt: Date;
}

/** The window containing `now`: an IST calendar day, or fixed slots of `ms` since the epoch. */
export function rateWindow(window: RateWindow, now: Date): { start: Date; end: Date } {
  if (window === 'ist-day') {
    const day = istDateString(now);
    return { start: startOfZonedDay(day), end: startOfZonedDay(addDays(day, 1)) };
  }
  const start = Math.floor(now.getTime() / window.ms) * window.ms;
  return { start: new Date(start), end: new Date(start + window.ms) };
}

/** Counts one hit for `key`; throws RateLimitError (with Retry-After) past the limit. */
export async function consumeRateLimit(
  key: string,
  rule: RateRule,
  now: Date = new Date(),
): Promise<RateState> {
  const { start, end } = rateWindow(rule.window, now);
  const { rows } = await getDb().execute<{ count: number }>(sql`
    insert into rate_limits (key, window_start, count) values (${key}, ${start}, 1)
    on conflict (key, window_start) do update set count = rate_limits.count + 1
    returning count`);
  const count = Number(rows[0]?.count ?? 1);
  if (count > rule.limit) {
    const retryAfter = Math.max(1, Math.ceil((end.getTime() - now.getTime()) / 1000));
    throw new RateLimitError(
      'You have reached the limit for this action. Please try again later.',
      retryAfter,
    );
  }
  return { count, remaining: rule.limit - count, resetAt: end };
}

/** Deletes windows that ended before `before` (the cleanup job). */
export async function pruneRateLimits(before: Date): Promise<number> {
  const deleted = await getDb()
    .delete(rateLimits)
    .where(lt(rateLimits.windowStart, before))
    .returning({ key: rateLimits.key });
  return deleted.length;
}
