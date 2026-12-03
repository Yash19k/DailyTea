import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { trends } from '../db/schema';
import {
  computeTrendRows,
  TREND_BASELINE_DAYS,
  type EntityHourCount,
  type TrendRow,
} from '../ranking/trends';

/**
 * Trend radar (SPEC §11.3). Every hour: recount `entity_counts` (stories per entity per
 * hour, from the classifier's entities), score rising entities against their 7-day
 * baseline and store a snapshot in `trends`.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Recent hours are recounted on every run: classification and merges still change them. */
export const RECOUNT_HOURS = 48;
/** Rows kept per snapshot (the page shows 10, the digest 3). */
const STORED_TRENDS = 50;

export interface Trend extends TrendRow {
  computedAt: string;
}

const floorHour = (d: Date) => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);

/** Rebuilds the last RECOUNT_HOURS of hourly counts. Entities are keyed in lower case. */
export async function refreshEntityCounts(now: Date): Promise<number> {
  const since = floorHour(new Date(now.getTime() - RECOUNT_HOURS * HOUR_MS)).toISOString();
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`delete from entity_counts where hour >= ${since}`);
    const res = await tx.execute(sql`
      insert into entity_counts (entity, hour, cluster_count)
      select lower(btrim(e)), date_trunc('hour', c.first_seen_at, 'UTC'), count(distinct c.id)::int
      from clusters c, unnest(c.entities) e
      where c.first_seen_at >= ${since} and c.is_tech_relevant and btrim(e) <> ''
      group by 1, 2`);
    return res.rowCount ?? 0;
  });
}

/** Scores entities from the stored counts and saves a snapshot. */
export async function computeTrends(now: Date): Promise<TrendRow[]> {
  const db = getDb();
  const since = new Date(now.getTime() - (TREND_BASELINE_DAYS + 1) * DAY_MS).toISOString();
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();

  type CountRow = { entity: string; hour: string; count: number };
  const counts = (
    await db.execute<CountRow>(sql`
      select entity, hour::text as hour, cluster_count as count
      from entity_counts
      where hour >= ${since}
        and entity in (select entity from entity_counts where hour >= ${dayAgo})`)
  ).rows.map((r): EntityHourCount => ({
    entity: r.entity,
    hour: new Date(r.hour),
    count: r.count,
  }));

  type FirstRow = { entity: string; first: string };
  const firstSeen = new Map(
    (
      await db.execute<FirstRow>(sql`
        select entity, min(hour)::text as first from entity_counts
        where entity in (select entity from entity_counts where hour >= ${dayAgo})
        group by entity`)
    ).rows.map((r) => [r.entity, new Date(r.first)] as const),
  );

  const rows = computeTrendRows(counts, firstSeen, now).slice(0, STORED_TRENDS);
  if (rows.length === 0) return rows;

  // Show each entity the way stories spell it most often ("OpenAI", not "openai").
  type NameRow = { key: string; name: string };
  const names = new Map(
    (
      await db.execute<NameRow>(sql`
        select lower(btrim(e)) as key, mode() within group (order by btrim(e)) as name
        from clusters c, unnest(c.entities) e
        where c.first_seen_at >= ${since}
          and lower(btrim(e)) in (select jsonb_array_elements_text(${JSON.stringify(rows.map((r) => r.entity))}::jsonb))
        group by 1`)
    ).rows.map((r) => [r.key, r.name] as const),
  );
  const named = rows.map((r) => ({ ...r, entity: names.get(r.entity) ?? r.entity }));

  await db.insert(trends).values(
    named.map((r) => ({
      computedAt: now,
      entity: r.entity,
      count24h: r.count24h,
      baselineDaily: r.baselineDaily,
      risingScore: r.risingScore,
      isNew: r.isNew,
      sparkline: r.sparkline,
    })),
  );
  return named;
}

/** The hourly job. */
export async function runTrends(opts: { now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const counted = await refreshEntityCounts(now);
  const rows = await computeTrends(now);
  const top = rows.filter((r) => r.risingScore > 0).slice(0, 3);
  return { hourlyCounts: counted, trends: rows.length, top: top.map((r) => r.entity) };
}

/** The latest snapshot, best first. */
export async function getTrends(limit = 10): Promise<Trend[]> {
  const db = getDb();
  const [latest] = await db
    .select({ at: trends.computedAt })
    .from(trends)
    .orderBy(desc(trends.computedAt))
    .limit(1);
  if (!latest) return [];
  const rows = await db
    .select()
    .from(trends)
    .where(eq(trends.computedAt, latest.at))
    .orderBy(desc(trends.risingScore), desc(trends.count24h))
    .limit(limit);
  return rows.map((r) => ({
    entity: r.entity,
    count24h: r.count24h,
    baselineDaily: r.baselineDaily,
    risingScore: r.risingScore,
    isNew: r.isNew,
    sparkline: r.sparkline,
    computedAt: r.computedAt.toISOString(),
  }));
}

/** The top rising terms for the digest (SPEC §11.1): only entities that are actually up. */
export async function topTrendTerms(limit = 3): Promise<string[]> {
  return (await getTrends(limit * 3))
    .filter((t) => t.risingScore > 0)
    .slice(0, limit)
    .map((t) => t.entity);
}
