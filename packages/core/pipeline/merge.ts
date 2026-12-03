import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { articles, clusterMerges, clusters } from '../db/schema';
import { llmAvailable } from '../llm/client';
import { getLogger } from '../util/logger';
import {
  CLUSTER_WINDOW_HOURS,
  clusterThresholds,
  findCandidates,
  lexicalSignals,
  lockClustering,
  matchRule,
  refreshCluster,
  type ClusterThresholds,
  type MatchRule,
  type Tx,
} from './cluster';
import { normalizeEntities } from './lexical';

/**
 * Duplicate-cluster merge pass, run before ranking. Greedy clustering is order-dependent:
 * an article that ties between two clusters, or a story whose first two headlines didn't
 * match each other, can leave one story split across two clusters. For every cluster
 * updated since the last pass we search candidates the way an article would, and fold
 * the smaller cluster into the bigger one when the join rules (SPEC §5.4 + guards) hold
 * *both ways*: the smaller cluster's headline article against the bigger cluster (centroid
 * and closest member, plus its titles), and the bigger headline against the smaller one.
 * Deliberately conservative: merging is single-linkage across whole clusters. On live data
 * one borderline member ("Huang speaks at GTC after Capitol Hill visit") otherwise pulled
 * a different story ("Huang to appear on Capitol Hill") into its cluster, and comparing
 * centroid with centroid merged different stories on one topic (three separate data
 * breaches): averaging strips what makes each story distinct.
 *
 * Templated headlines ("<Company> data breach affects N individuals") also sit in the
 * semantic band with plenty of shared words, so a match that leans on wording needs to
 * know each story's subject: the LLM's entities of both clusters must not conflict. With
 * an LLM configured such merges wait until both clusters are classified (clusters
 * classified since the last pass are checked again); without one, the entity list is all
 * there is.
 *
 * Merging moves articles, reactions, shares and Top-5 history to the kept cluster and
 * records the old id in `cluster_merges`, so shared /story/<old-id> links still resolve.
 */

const HOUR_MS = 3_600_000;
const MEMBER_TITLES = 5;
/** Upper bound of clusters checked per pass (the first pass looks at the whole window). */
const MAX_CHECKED = 3_000;

export interface MergeSide {
  id: string;
  title: string;
  memberTitles: readonly string[];
  entities: readonly string[];
  sourceCount: number;
  articleCount: number;
  firstSeenAt: Date;
  /** Classified by the LLM: `entities` then name the story's subjects. */
  classified: boolean;
}

/** The kept cluster has more outlets, then more articles, then was seen first. */
export function mergeOrder(a: MergeSide, b: MergeSide): { keep: MergeSide; drop: MergeSide } {
  const bFirst =
    b.sourceCount - a.sourceCount ||
    b.articleCount - a.articleCount ||
    a.firstSeenAt.getTime() - b.firstSeenAt.getTime() ||
    a.id.localeCompare(b.id);
  return bFirst > 0 ? { keep: b, drop: a } : { keep: a, drop: b };
}

const headlineAgainst = (side: MergeSide, other: MergeSide) =>
  lexicalSignals(
    { title: side.title, subjects: side.classified ? side.entities : [] },
    { titles: [other.title, ...other.memberTitles], entities: other.entities },
  );

/**
 * Headline-article similarities between two clusters: `forward` = drop's headline article
 * against the keep cluster, `reverse` = keep's against drop (null without vectors).
 */
export interface MergeSimilarity {
  forward: number | null;
  reverse: number | null;
}

/**
 * The join rule under which `drop` folds into `keep`, or null: it must hold both ways.
 * With `awaitClassification`, a match that leans on wording also needs both clusters
 * classified (their LLM entities feed the subject-conflict guard).
 */
export function mergeRule(
  drop: MergeSide,
  keep: MergeSide,
  sim: MergeSimilarity,
  t: ClusterThresholds,
  opts: { awaitClassification?: boolean } = {},
): { rule: MatchRule; jaccard: number } | null {
  const forward = headlineAgainst(drop, keep);
  const rule = matchRule(forward, sim.forward, t);
  if (!rule) return null;
  const reverse = matchRule(headlineAgainst(keep, drop), sim.reverse, t);
  if (!reverse) return null;
  const wording = rule !== 'semantic' || reverse !== 'semantic';
  if (wording && opts.awaitClassification && !(drop.classified && keep.classified)) return null;
  return { rule, jaccard: forward.jaccard };
}

export interface MergedPair {
  keepId: string;
  dropId: string;
  keepTitle: string;
  dropTitle: string;
  rule: MatchRule;
  similarity: number | null;
}

export interface MergeResult {
  checked: number;
  merged: number;
  pairs: MergedPair[];
}

async function loadSide(
  tx: Tx,
  id: string,
): Promise<(MergeSide & { headlineVector: number[] | null }) | null> {
  const [c] = await tx
    .select({
      id: clusters.id,
      title: clusters.title,
      entities: clusters.entities,
      sourceCount: clusters.sourceCount,
      articleCount: clusters.articleCount,
      firstSeenAt: clusters.firstSeenAt,
      classifiedAt: clusters.classifiedAt,
      headlineVector: articles.embedding,
    })
    .from(clusters)
    .leftJoin(articles, eq(articles.id, clusters.representativeArticleId))
    .where(eq(clusters.id, id));
  if (!c) return null;
  const members = await tx
    .select({ title: articles.title })
    .from(articles)
    .where(eq(articles.clusterId, id))
    .orderBy(sql`${articles.fetchedAt} desc`)
    .limit(MEMBER_TITLES);
  const { classifiedAt, ...side } = c;
  return { ...side, classified: classifiedAt !== null, memberTitles: members.map((m) => m.title) };
}

/**
 * How close cluster `fromId`'s headline article is to cluster `toId`: the weaker of its
 * similarity to the centroid and to the closest member, as for an article joining.
 */
async function headlineSimilarity(tx: Tx, fromId: string, toId: string): Promise<number | null> {
  const { rows } = await tx.execute<{ sim: number | null }>(sql`
    select least(1 - (t.centroid <=> r.embedding),
                 coalesce((select max(1 - (m.embedding <=> r.embedding)) from articles m
                           where m.cluster_id = t.id and m.embedding is not null), 0)) as sim
    from clusters t
    join clusters f on f.id = ${fromId}::uuid
    join articles r on r.id = f.representative_article_id
    where t.id = ${toId}::uuid and t.centroid is not null and r.embedding is not null`);
  const sim = rows[0]?.sim;
  return sim === null || sim === undefined ? null : Number(sim);
}

/** Folds `dropId` into `keepId` (inside the clustering lock). */
export async function mergeInto(tx: Tx, dropId: string, keepId: string, now: Date): Promise<void> {
  const [keep] = await tx
    .select({ entities: clusters.entities })
    .from(clusters)
    .where(eq(clusters.id, keepId));
  const [drop] = await tx
    .select({ entities: clusters.entities })
    .from(clusters)
    .where(eq(clusters.id, dropId));
  if (!keep || !drop) return;
  const entities = JSON.stringify(normalizeEntities([...keep.entities, ...drop.entities]));
  const keepUuid = sql`${keepId}::uuid`;
  const dropUuid = sql`${dropId}::uuid`;

  await tx.execute(
    sql`update articles set cluster_id = ${keepUuid} where cluster_id = ${dropUuid}`,
  );
  // One reaction per device and emoji: drop the ones the kept story already has.
  await tx.execute(sql`
    delete from reactions r using reactions k
    where r.cluster_id = ${dropUuid} and k.cluster_id = ${keepUuid}
      and k.device_id = r.device_id and k.emoji = r.emoji`);
  await tx.execute(
    sql`update reactions set cluster_id = ${keepUuid} where cluster_id = ${dropUuid}`,
  );
  await tx.execute(sql`update shares set cluster_id = ${keepUuid} where cluster_id = ${dropUuid}`);
  await tx.execute(sql`
    delete from top_picks d using top_picks k
    where d.cluster_id = ${dropUuid} and k.cluster_id = ${keepUuid}
      and k.snapshot_at = d.snapshot_at`);
  await tx.execute(
    sql`update top_picks set cluster_id = ${keepUuid} where cluster_id = ${dropUuid}`,
  );
  await tx.execute(sql`
    update digests set cluster_ids = array_replace(cluster_ids, ${dropUuid}, ${keepUuid})
    where ${dropUuid} = any(cluster_ids)`);
  // The kept story inherits what it lacks: classification, Top-5 scoring, and the
  // breaking-alert mark (so one story never pushes twice).
  await tx.execute(sql`
    update clusters k set
      entities = array(select jsonb_array_elements_text(${entities}::jsonb)),
      first_seen_at = least(k.first_seen_at, d.first_seen_at),
      peak_hot_score = greatest(k.peak_hot_score, d.peak_hot_score),
      breaking_alerted_at = coalesce(k.breaking_alerted_at, d.breaking_alerted_at),
      share_score = coalesce(k.share_score, d.share_score),
      share_hook = coalesce(k.share_hook, d.share_hook),
      llm_scored_at = coalesce(k.llm_scored_at, d.llm_scored_at),
      category = case when k.classified_at is null and d.classified_at is not null
                      then d.category else k.category end,
      tags = case when k.classified_at is null and d.classified_at is not null
                  then d.tags else k.tags end,
      is_promotional = case when k.classified_at is null and d.classified_at is not null
                            then d.is_promotional else k.is_promotional end,
      is_tech_relevant = case when k.classified_at is null and d.classified_at is not null
                              then d.is_tech_relevant else k.is_tech_relevant end,
      low_signal = case when k.classified_at is null and d.classified_at is not null
                        then d.low_signal else k.low_signal end,
      classified_at = coalesce(k.classified_at, d.classified_at)
    from clusters d
    where k.id = ${keepUuid} and d.id = ${dropUuid}`);
  // Old links resolve in one hop: anything that pointed at the dropped cluster moves on.
  await tx.update(clusterMerges).set({ intoId: keepId }).where(eq(clusterMerges.intoId, dropId));
  await tx
    .insert(clusterMerges)
    .values({ fromId: dropId, intoId: keepId, mergedAt: now })
    .onConflictDoUpdate({
      target: clusterMerges.fromId,
      set: { intoId: keepId, mergedAt: now },
    });
  await tx.delete(clusters).where(eq(clusters.id, dropId)); // cascades its summaries
  await refreshCluster(tx, keepId, now);
}

/**
 * Checks clusters updated or classified after `since` (default: the whole 72 h window)
 * against their candidates and merges duplicates. Each check runs in its own short
 * transaction. `awaitClassification` defaults to "an LLM is configured".
 */
export async function mergeDuplicateClusters(
  opts: {
    now?: Date;
    since?: Date;
    thresholds?: ClusterThresholds;
    awaitClassification?: boolean;
  } = {},
): Promise<MergeResult> {
  const now = opts.now ?? new Date();
  const t = opts.thresholds ?? clusterThresholds();
  const awaitClassification = opts.awaitClassification ?? llmAvailable();
  const windowStart = new Date(now.getTime() - CLUSTER_WINDOW_HOURS * HOUR_MS);
  const since = opts.since && opts.since > windowStart ? opts.since : windowStart;
  const log = getLogger('merge');
  const db = getDb();

  // Smallest first: small clusters are the usual strays.
  const { rows } = await db.execute<{ id: string }>(sql`
    select id::text as id from clusters
    where last_updated_at > ${since}
       or (classified_at > ${since} and last_updated_at > ${windowStart})
    order by source_count asc, article_count asc, first_seen_at desc
    limit ${MAX_CHECKED}`);

  const gone = new Set<string>();
  const pairs: MergedPair[] = [];
  for (const { id } of rows) {
    if (gone.has(id)) continue;
    const pair = await db.transaction(async (tx): Promise<MergedPair | null> => {
      await lockClustering(tx);
      const self = await loadSide(tx, id);
      if (!self) return null;
      // Candidates are scored the way this cluster's headline article would be.
      const candidates = await findCandidates(
        tx,
        { title: self.title, embedding: self.headlineVector, excludeId: id },
        now,
      );
      let best: (MergedPair & { score: number; keepSources: number }) | null = null;
      for (const c of candidates) {
        if (gone.has(c.id)) continue;
        const other: MergeSide = {
          id: c.id,
          title: c.title,
          memberTitles: c.memberTitles,
          entities: c.entities,
          sourceCount: c.sourceCount ?? 1,
          articleCount: c.articleCount ?? 1,
          firstSeenAt: c.firstSeenAt ?? now,
          classified: c.classified ?? false,
        };
        const selfToOther = self.headlineVector ? c.similarity : null;
        // Both directions must pass, so skip the second query when this one cannot.
        if (!matchRule(headlineAgainst(self, other), selfToOther, t)) continue;
        const otherToSelf = selfToOther === null ? null : await headlineSimilarity(tx, c.id, id);
        const { keep, drop } = mergeOrder(self, other);
        const sim: MergeSimilarity =
          drop.id === id
            ? { forward: selfToOther, reverse: otherToSelf }
            : { forward: otherToSelf, reverse: selfToOther };
        const decision = mergeRule(drop, keep, sim, t, { awaitClassification });
        if (!decision) continue;
        const similarity =
          sim.forward !== null && sim.reverse !== null ? Math.min(sim.forward, sim.reverse) : null;
        const score = similarity !== null ? 1 + similarity : decision.jaccard;
        if (
          !best ||
          score > best.score ||
          (score === best.score && keep.sourceCount > best.keepSources)
        ) {
          best = {
            keepId: keep.id,
            dropId: drop.id,
            keepTitle: keep.title,
            dropTitle: drop.title,
            rule: decision.rule,
            similarity,
            score,
            keepSources: keep.sourceCount,
          };
        }
      }
      if (!best) return null;
      await mergeInto(tx, best.dropId, best.keepId, now);
      const { score: _score, keepSources: _keepSources, ...pair } = best;
      return pair;
    });
    if (pair) {
      gone.add(pair.dropId);
      pairs.push(pair);
      log.info(
        { keep: pair.keepId, drop: pair.dropId, rule: pair.rule, similarity: pair.similarity },
        `merged "${pair.dropTitle}" into "${pair.keepTitle}"`,
      );
    }
  }
  return { checked: rows.length, merged: pairs.length, pairs };
}

/** Follows a merged cluster id to the cluster that absorbed it (for old /story links). */
export async function resolveMergedClusterId(id: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ intoId: clusterMerges.intoId })
    .from(clusterMerges)
    .where(eq(clusterMerges.fromId, id));
  return row?.intoId ?? null;
}
