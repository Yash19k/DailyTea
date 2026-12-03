import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { sources } from '../db/schema';
import {
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
  type AdminSource,
  type AdminSourceState,
} from '../shared/admin';
import type { SourceRunStatus, SourceType } from '../shared/domain';
import { NotFoundError } from '../util/errors';

/**
 * Sources health for /admin (SPEC §11.7, §3.3): last fetch, items, error and status, with
 * toggles and weights. Auto-disabled sources (5 failures in a row) show red.
 */

/** A source that hasn't been fetched for this many cadences is stale. */
const STALE_CADENCES = 4;

type Row = {
  id: number;
  slug: string;
  name: string;
  type: SourceType;
  homepage: string | null;
  url: string;
  weight: number;
  enabled: boolean;
  fetch_every_minutes: number;
  last_fetched_at: Date | string | null;
  last_status: SourceRunStatus | null;
  last_item_count: number | null;
  last_error: string | null;
  consecutive_failures: number;
  disabled_reason: string | null;
  brittle: boolean;
  runs24h: number;
  failures24h: number;
  articles24h: number;
};

const iso = (v: Date | string | null): string | null =>
  v === null ? null : new Date(v).toISOString();

export function sourceState(
  s: Pick<
    AdminSource,
    | 'enabled'
    | 'disabledReason'
    | 'lastStatus'
    | 'lastFetchedAt'
    | 'brittle'
    | 'lastItemCount'
    | 'fetchEveryMinutes'
    | 'consecutiveFailures'
  >,
  now: Date = new Date(),
): { state: AdminSourceState; note: string | null } {
  if (!s.enabled) {
    return s.disabledReason
      ? { state: 'down', note: s.disabledReason }
      : { state: 'off', note: 'Turned off' };
  }
  if (s.lastStatus === 'error') {
    return { state: 'down', note: `Failing (${s.consecutiveFailures} in a row)` };
  }
  if (!s.lastFetchedAt) return { state: 'warn', note: 'Never fetched' };
  const ageMin = (now.getTime() - new Date(s.lastFetchedAt).getTime()) / 60_000;
  // Night cadence is hourly, so give every source at least 4 h.
  if (ageMin > Math.max(240, STALE_CADENCES * s.fetchEveryMinutes)) {
    return { state: 'warn', note: `No fetch for ${Math.round(ageMin / 60)} h` };
  }
  if (s.brittle && (s.lastStatus === 'empty' || s.lastItemCount === 0)) {
    return { state: 'warn', note: 'Scraper found 0 items: check the page layout' };
  }
  return { state: 'ok', note: null };
}

export async function adminSources(now: Date = new Date()): Promise<AdminSource[]> {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const { rows } = await getDb().execute<Row>(sql`
    select s.id, s.slug, s.name, s.type, s.homepage, s.url, s.weight, s.enabled,
           s.fetch_every_minutes, s.last_fetched_at, s.last_status, s.last_item_count,
           s.last_error, s.consecutive_failures, s.disabled_reason,
           coalesce(s.config->>'brittle' = 'true', false) as brittle,
           coalesce(r.runs, 0)::int as runs24h,
           coalesce(r.failures, 0)::int as failures24h,
           coalesce(a.n, 0)::int as articles24h
    from sources s
    left join (
      select source_id, count(*) as runs, count(*) filter (where status = 'error') as failures
      from source_runs where started_at > ${since} group by source_id
    ) r on r.source_id = s.id
    left join (
      select source_id, count(*) as n from articles where fetched_at > ${since} group by source_id
    ) a on a.source_id = s.id
    order by s.name`);
  return rows.map((r) => {
    const base = {
      id: Number(r.id),
      slug: r.slug,
      name: r.name,
      type: r.type,
      homepage: r.homepage ?? r.url,
      weight: Number(r.weight),
      enabled: r.enabled,
      fetchEveryMinutes: Number(r.fetch_every_minutes),
      lastFetchedAt: iso(r.last_fetched_at),
      lastStatus: r.last_status,
      lastItemCount: r.last_item_count === null ? null : Number(r.last_item_count),
      lastError: r.last_error,
      consecutiveFailures: Number(r.consecutive_failures),
      disabledReason: r.disabled_reason,
      brittle: r.brittle,
      runs24h: r.runs24h,
      failures24h: r.failures24h,
      articles24h: r.articles24h,
    };
    return { ...base, ...sourceState(base, now) };
  });
}

export const sourcePatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    weight: z.number().min(SOURCE_WEIGHT_MIN).max(SOURCE_WEIGHT_MAX).optional(),
  })
  .refine((p) => p.enabled !== undefined || p.weight !== undefined, 'Nothing to change');

export type SourcePatch = z.infer<typeof sourcePatchSchema>;

/** Toggles or re-weights a source. Turning one back on clears its failure streak. */
export async function updateSource(
  id: number,
  patch: SourcePatch,
  now: Date = new Date(),
): Promise<{ id: number; enabled: boolean; weight: number }> {
  const set: Partial<typeof sources.$inferInsert> = { updatedAt: now };
  if (patch.weight !== undefined) set.weight = Math.round(patch.weight * 100) / 100;
  if (patch.enabled !== undefined) {
    set.enabled = patch.enabled;
    if (patch.enabled) {
      set.consecutiveFailures = 0;
      set.disabledReason = null;
    }
  }
  const [row] = await getDb()
    .update(sources)
    .set(set)
    .where(eq(sources.id, id))
    .returning({ id: sources.id, enabled: sources.enabled, weight: sources.weight });
  if (!row) throw new NotFoundError('No such source');
  return row;
}
