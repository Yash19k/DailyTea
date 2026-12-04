import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { getSetting } from '../settings';
import type { Category } from '../shared/categories';
import type { Engagement, HotComponents } from '../shared/domain';
import { getLogger } from '../util/logger';
import {
  computeHot,
  DEFAULT_RANKING_WEIGHTS,
  MOMENTUM_WINDOW_HOURS,
  percentileRanks,
  sumEngagement,
  type RankingWeights,
} from './hot';
import { whyHot } from './why-hot';

/**
 * The rank step (SPEC §6.1–6.2): hot score, components, why-hot chips and hot_display for
 * every cluster first seen in the last 72 h; hot_display is the percentile among visible
 * clusters from the last 48 h that have a positive score (0 for the rest). One bulk
 * UPDATE per 500 clusters; `history` (written by the engagement job) is preserved.
 */

export const RANK_WINDOW_HOURS = 72;
export const DISPLAY_WINDOW_HOURS = 48;
const WRITE_CHUNK = 500;
const HOUR_MS = 3_600_000;

export interface RankClusterRow {
  id: string;
  title: string;
  category: Category;
  isPromotional: boolean;
  lowSignal: boolean;
  importance: number | null;
  isTechRelevant: boolean;
  firstSeenAt: Date;
  earliestPublishedAt: Date | null;
  sourceCount: number;
  breakingAlertedAt: Date | null;
}

export interface RankMemberRow {
  clusterId: string;
  /** Outlet key (outlet_domain, else the source): one vote per outlet. */
  outlet: string;
  weight: number;
  official: boolean;
  org: string | null;
  engagement: Engagement;
  /** When this outlet's coverage appeared: min(published_at, fetched_at). */
  joinedAt: Date;
}

export interface RankedCluster {
  id: string;
  title: string;
  category: Category;
  sourceCount: number;
  hotScore: number;
  /** 0 outside the 48 h window and for hidden (not tech-relevant) clusters. */
  hotDisplay: number;
  whyHot: string[];
  components: HotComponents;
  /** First seen in the last 48 h and tech-relevant: part of the percentile population. */
  displayed: boolean;
  isPromotional: boolean;
  isTechRelevant: boolean;
  breakingAlertedAt: Date | null;
}

/**
 * Pure scoring of loaded rows (also what an admin "preview these weights" view runs).
 * Returned hottest first.
 */
export function scoreClusters(
  rows: readonly RankClusterRow[],
  members: readonly RankMemberRow[],
  reactors: ReadonlyMap<string, number>,
  now: Date,
  weights: Readonly<RankingWeights> = DEFAULT_RANKING_WEIGHTS,
  topicBoosts?: Readonly<Partial<Record<Category, number>>>,
): RankedCluster[] {
  const byCluster = new Map<string, RankMemberRow[]>();
  for (const m of members) {
    const list = byCluster.get(m.clusterId);
    if (list) list.push(m);
    else byCluster.set(m.clusterId, [m]);
  }
  const momentumSince = now.getTime() - MOMENTUM_WINDOW_HOURS * HOUR_MS;
  const displaySince = now.getTime() - DISPLAY_WINDOW_HOURS * HOUR_MS;

  const scored = rows.map((c) => {
    const list = byCluster.get(c.id) ?? [];
    const outlets = new Map<string, { weight: number; joinedAt: number }>();
    let official: { org: string; weight: number } | null = null;
    for (const m of list) {
      const o = outlets.get(m.outlet);
      const joined = m.joinedAt.getTime();
      if (!o) outlets.set(m.outlet, { weight: m.weight, joinedAt: joined });
      else {
        o.weight = Math.max(o.weight, m.weight);
        o.joinedAt = Math.min(o.joinedAt, joined);
      }
      if (m.official && m.org && (!official || m.weight > official.weight)) {
        official = { org: m.org, weight: m.weight };
      }
    }
    const totals = sumEngagement(list.map((m) => m.engagement));
    // Outlets that joined in the last 2 h after the first one: breaking a story isn't momentum.
    const sourcesJoined2h = [...outlets.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .slice(1)
      .filter((o) => o.joinedAt > momentumSince).length;
    const uniqueReactors = reactors.get(c.id) ?? 0;
    const hot = computeHot(
      {
        category: c.category,
        earliestPublishedAt: c.earliestPublishedAt,
        firstSeenAt: c.firstSeenAt,
        sourceCount: c.sourceCount,
        outletWeights: [...outlets.values()].map((o) => o.weight),
        totals,
        sourcesJoined2h,
        isPromotional: c.isPromotional,
        lowSignal: c.lowSignal,
        importance: c.importance,
        uniqueReactors,
      },
      now,
      weights,
      topicBoosts,
    );
    const chips = whyHot(
      {
        sourceCount: c.sourceCount,
        totals,
        sourcesJoined2h,
        officialOrg: official?.org ?? null,
        officialWeight: official?.weight,
        ageH: hot.components.ageH ?? 0,
        uniqueReactors,
        importance: c.importance,
      },
      weights,
    );
    const ranked: RankedCluster = {
      id: c.id,
      title: c.title,
      category: c.category,
      sourceCount: c.sourceCount,
      hotScore: hot.score,
      hotDisplay: 0,
      whyHot: chips,
      components: hot.components,
      displayed: c.isTechRelevant && c.firstSeenAt.getTime() > displaySince,
      isPromotional: c.isPromotional,
      isTechRelevant: c.isTechRelevant,
      breakingAlertedAt: c.breakingAlertedAt,
    };
    return ranked;
  });

  // The hot meter compares stories that show any heat: most clusters are lone articles
  // scoring 0, and counting them would put every story with a single signal at ≥ 90.
  const population = scored.filter((c) => c.displayed && c.hotScore > 0);
  const pct = percentileRanks(population.map((c) => c.hotScore));
  population.forEach((c, i) => {
    c.hotDisplay = pct[i]!;
  });
  return scored.sort((a, b) => b.hotScore - a.hotScore);
}

const toDate = (v: Date | string | null): Date | null => (v === null ? null : new Date(v));

/** Rows, members and reactor counts for the 72 h window (rank job, admin weight preview). */
export async function loadRankInputs(now: Date): Promise<{
  rows: RankClusterRow[];
  members: RankMemberRow[];
  reactors: Map<string, number>;
}> {
  const db = getDb();
  const since = new Date(now.getTime() - RANK_WINDOW_HOURS * HOUR_MS);
  const clusterRows = await db.execute<{
    id: string;
    title: string;
    category: Category;
    is_promotional: boolean;
    low_signal: boolean;
    importance: number | null;
    is_tech_relevant: boolean;
    first_seen_at: Date | string;
    earliest_published_at: Date | string | null;
    source_count: number;
    breaking_alerted_at: Date | string | null;
  }>(sql`
    select c.id::text as id, c.title, c.category, c.is_promotional, c.low_signal, c.importance,
           c.is_tech_relevant, c.first_seen_at, c.earliest_published_at, c.source_count,
           c.breaking_alerted_at
    from clusters c
    where c.first_seen_at > ${since}`);
  const memberRows = await db.execute<{
    cluster_id: string;
    outlet: string;
    weight: number;
    official: boolean;
    org: string | null;
    engagement: Engagement | null;
    joined_at: Date | string;
  }>(sql`
    select a.cluster_id::text as cluster_id,
           coalesce(a.outlet_domain, 'source:' || a.source_id) as outlet,
           s.weight, coalesce(s.config->>'official' = 'true', false) as official,
           s.config->>'org' as org, a.engagement,
           least(coalesce(a.published_at, a.fetched_at), a.fetched_at) as joined_at
    from articles a
    join sources s on s.id = a.source_id
    join clusters c on c.id = a.cluster_id
    where c.first_seen_at > ${since}`);
  const reactorRows = await db.execute<{ cluster_id: string; reactors: number }>(sql`
    select r.cluster_id::text as cluster_id, count(distinct r.device_id)::int as reactors
    from reactions r join clusters c on c.id = r.cluster_id
    where c.first_seen_at > ${since}
    group by r.cluster_id`);

  return {
    rows: clusterRows.rows.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      isPromotional: r.is_promotional,
      lowSignal: r.low_signal,
      importance: r.importance === null ? null : Number(r.importance),
      isTechRelevant: r.is_tech_relevant,
      firstSeenAt: new Date(r.first_seen_at),
      earliestPublishedAt: toDate(r.earliest_published_at),
      sourceCount: Number(r.source_count),
      breakingAlertedAt: toDate(r.breaking_alerted_at),
    })),
    members: memberRows.rows.map((m) => ({
      clusterId: m.cluster_id,
      outlet: m.outlet,
      weight: Number(m.weight),
      official: m.official,
      org: m.org,
      engagement: m.engagement ?? {},
      joinedAt: new Date(m.joined_at),
    })),
    reactors: new Map(reactorRows.rows.map((r) => [r.cluster_id, Number(r.reactors)])),
  };
}

export interface RankResult {
  ranked: number;
  displayed: number;
  /** Hottest first. */
  clusters: RankedCluster[];
}

/** Scores the 72 h window and writes hot_score, hot_display, components and chips. */
export async function rankClusters(opts: { now?: Date } = {}): Promise<RankResult> {
  const now = opts.now ?? new Date();
  const [weights, topicBoosts] = await Promise.all([
    getSetting('ranking_weights'),
    getSetting('topic_boosts'),
  ]);
  const { rows, members, reactors } = await loadRankInputs(now);
  const ranked = scoreClusters(rows, members, reactors, now, weights, topicBoosts);
  const db = getDb();

  for (let i = 0; i < ranked.length; i += WRITE_CHUNK) {
    const payload = JSON.stringify(
      ranked.slice(i, i + WRITE_CHUNK).map((c) => ({
        id: c.id,
        hot_score: c.hotScore,
        hot_display: c.hotDisplay,
        components: c.components,
        why_hot: c.whyHot,
      })),
    );
    await db.execute(sql`
      update clusters c set
        hot_score = v.hot_score,
        hot_display = v.hot_display,
        hot_components = v.components || jsonb_build_object(
          'history', coalesce(c.hot_components->'history', '[]'::jsonb)),
        why_hot = array(select jsonb_array_elements_text(v.why_hot)),
        peak_hot_score = greatest(c.peak_hot_score, v.hot_score),
        ranked_at = ${now}
      from jsonb_to_recordset(${payload}::jsonb)
        as v(id uuid, hot_score float8, hot_display int, components jsonb, why_hot jsonb)
      where c.id = v.id`);
  }
  // Stories that aged out of the 48 h window stop showing a hot meter.
  const displaySince = new Date(now.getTime() - DISPLAY_WINDOW_HOURS * HOUR_MS);
  await db.execute(sql`
    update clusters set hot_display = 0
    where hot_display <> 0 and first_seen_at <= ${displaySince}`);

  const displayed = ranked.filter((c) => c.displayed).length;
  getLogger('rank').info({ ranked: ranked.length, displayed }, 'ranked clusters');
  return { ranked: ranked.length, displayed, clusters: ranked };
}
