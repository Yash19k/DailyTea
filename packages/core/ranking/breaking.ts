import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { getEnv } from '../env';
import type { Category } from '../shared/categories';
import { istDateString, isQuietHours, startOfZonedDay } from '../shared/time';
import type { RankedCluster } from './rank';

/**
 * Breaking alerts (SPEC §11.6): hot_display ≥ BREAKING_THRESHOLD and ≥ 6 outlets, not yet
 * alerted, at most 2 per IST day, never during quiet hours (23:00–07:30 IST). Two extra
 * guards: breaking means new (≤ 12 h old), and at most one alert per rank run so two
 * stories crossing the line together don't arrive as a burst.
 *
 * The rank job claims the alert here (sets breaking_alerted_at, at-most-once) and hands it
 * to a notifier hook: web push arrives with the PWA phase, the optional WhatsApp bot can
 * post it too.
 */

export const BREAKING_MIN_SOURCES = 6;
export const BREAKING_MAX_PER_DAY = 2;
export const BREAKING_MAX_AGE_HOURS = 12;
const BREAKING_LOCK_KEY = 7_420_002;
/** Covers the rank window: older clusters can't be candidates. */
const ALERT_LOOKBACK_HOURS = 72;

export type BreakingCandidate = Pick<
  RankedCluster,
  | 'id'
  | 'hotScore'
  | 'hotDisplay'
  | 'sourceCount'
  | 'displayed'
  | 'isPromotional'
  | 'isTechRelevant'
  | 'breakingAlertedAt'
> & { ageH: number };

export function isBreakingEligible(c: BreakingCandidate, threshold: number): boolean {
  return (
    !c.breakingAlertedAt &&
    c.displayed &&
    c.isTechRelevant &&
    !c.isPromotional &&
    c.hotDisplay >= threshold &&
    c.sourceCount >= BREAKING_MIN_SOURCES &&
    c.ageH <= BREAKING_MAX_AGE_HOURS
  );
}

/** The one story to alert now, or null (quiet hours, daily cap reached, nothing eligible). */
export function pickBreaking<T extends BreakingCandidate>(
  candidates: readonly T[],
  opts: { threshold: number; now: Date; alertedToday: number },
): T | null {
  if (isQuietHours(opts.now) || opts.alertedToday >= BREAKING_MAX_PER_DAY) return null;
  let best: T | null = null;
  for (const c of candidates) {
    if (isBreakingEligible(c, opts.threshold) && (!best || c.hotScore > best.hotScore)) best = c;
  }
  return best;
}

export interface BreakingAlert {
  clusterId: string;
  title: string;
  category: Category;
  sourceCount: number;
  hotDisplay: number;
  whyHot: string[];
  alertedAt: Date;
}

export const toBreakingCandidate = (c: RankedCluster): BreakingCandidate & RankedCluster => ({
  ...c,
  ageH: c.components.ageH ?? Number.POSITIVE_INFINITY,
});

/**
 * Picks and claims at most one breaking story. The claim runs under an advisory lock
 * and re-counts today's alerts, so overlapping runs can't exceed the daily cap or
 * alert one story twice.
 */
export async function claimBreaking(
  ranked: readonly RankedCluster[],
  now: Date,
): Promise<BreakingAlert | null> {
  const threshold = getEnv().BREAKING_THRESHOLD;
  const candidates = ranked.map(toBreakingCandidate);
  if (!pickBreaking(candidates, { threshold, now, alertedToday: 0 })) return null;

  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BREAKING_LOCK_KEY})`);
    const dayStart = startOfZonedDay(istDateString(now));
    // Alerts in the rank window (any day) rule a story out; today's count toward the cap.
    const windowStart = new Date(now.getTime() - ALERT_LOOKBACK_HOURS * 3_600_000);
    const { rows } = await tx.execute<{ n: number; ids: string[] | null }>(sql`
      select count(*) filter (where breaking_alerted_at >= ${dayStart})::int as n,
             array_agg(id::text) as ids
      from clusters where breaking_alerted_at > ${windowStart}`);
    const alreadyAlerted = new Set(rows[0]?.ids ?? []);
    const pick = pickBreaking(
      candidates.filter((c) => !alreadyAlerted.has(c.id)),
      { threshold, now, alertedToday: Number(rows[0]?.n ?? 0) },
    );
    if (!pick) return null;
    const claimed = await tx.execute<{ id: string }>(sql`
      update clusters set breaking_alerted_at = ${now}
      where id = ${pick.id}::uuid and breaking_alerted_at is null
      returning id::text as id`);
    if (claimed.rows.length === 0) return null;
    return {
      clusterId: pick.id,
      title: pick.title,
      category: pick.category,
      sourceCount: pick.sourceCount,
      hotDisplay: pick.hotDisplay,
      whyHot: pick.whyHot,
      alertedAt: now,
    };
  });
}
