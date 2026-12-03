import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { articles, clusters, sources } from '../db/schema';
import { getEnv } from '../env';
import { NotFoundError } from '../util/errors';
import {
  affiliatedKeys,
  extractEntities,
  intersectionSize,
  normalizeEntities,
  sharedEntityCount,
  titleTokens,
  titleWords,
} from './lexical';

/**
 * Story clustering (SPEC §5.4). Each article joins the best matching cluster updated in
 * the last 72 h, or starts a new one:
 *  a. same canonical URL → same article row already (ingest dedupes), so same cluster;
 *  b. semantic: sim ≥ HIGH joins; LOW ≤ sim < HIGH joins only if title Jaccard ≥ 0.35
 *     or ≥ 2 shared entities;
 *  c. lexical-only (article or cluster has no vector): Jaccard ≥ 0.5, or ≥ 0.35 with
 *     ≥ 2 shared entities.
 * Two guards (calibrated on live data, see CLAUDE.md "Tuned thresholds") apply to every
 * lexical decision: a Jaccard match needs ≥ 2 shared title tokens (one-word overlaps of
 * short headlines are noise), and headlines that name different known entities and none
 * in common ("Anthropic raises $1B" / "Mistral raises $1B") never match lexically —
 * people and products count as their company ("Jensen Huang" ~ "Nvidia").
 * Then centroid, distinct-outlet source_count, representative, title and content_version
 * are recomputed from the members. Assignment runs under an advisory lock so parallel
 * workers can't create twin clusters for the same story.
 */

export const CLUSTER_WINDOW_HOURS = 72;
const SEMANTIC_CANDIDATES = 5;
const LEXICAL_CANDIDATES = 15;
const MEMBER_TITLES = 5;
const MAX_QUERY_WORDS = 12;
const CLUSTER_LOCK_KEY = 7_420_001;
/** Lexical rule constants (SPEC §5.4 + the shared-token guard). */
export const LEXICAL = {
  joinJaccard: 0.5,
  assistJaccard: 0.35,
  assistEntities: 2,
  minSharedTokens: 2,
} as const;

export interface ClusterThresholds {
  high: number;
  low: number;
}

export function clusterThresholds(): ClusterThresholds {
  const env = getEnv();
  return { high: env.CLUSTER_HIGH, low: env.CLUSTER_LOW };
}

export interface ClusterCandidate {
  id: string;
  title: string;
  entities: string[];
  memberTitles: string[];
  /** min(centroid, closest member) cosine similarity; null when either side has no vector. */
  similarity: number | null;
  /** Distinct outlets so far; breaks ties between equally good matches. */
  sourceCount?: number;
  articleCount?: number;
  firstSeenAt?: Date;
  /** Classified by the LLM, so `entities` name what the story is about. */
  classified?: boolean;
}

export type MatchRule = 'semantic' | 'semantic+lexical' | 'lexical';

export interface MatchDecision {
  clusterId: string;
  rule: MatchRule;
  similarity: number | null;
  jaccard: number;
  sharedEntities: number;
}

/** Bounded memo for per-title work that repeats across candidate comparisons. */
function memo<T>(fn: (s: string) => T, max = 5_000): (s: string) => T {
  const cache = new Map<string, T>();
  return (s) => {
    let v = cache.get(s);
    if (v === undefined) {
      if (cache.size >= max) cache.clear();
      v = fn(s);
      cache.set(s, v);
    }
    return v;
  };
}
const tokensOf: (title: string) => ReadonlySet<string> = memo(titleTokens);
const titleEntitiesOf: (title: string) => readonly string[] = memo(extractEntities);

export interface LexicalSignals {
  /** Best title-token Jaccard against the cluster's titles. */
  jaccard: number;
  /** Shared title tokens behind that best Jaccard. */
  sharedTokens: number;
  /** Shared named entities (article title + excerpt vs cluster entities + titles). */
  sharedEntities: number;
  /** Both sides name known subjects, but none in common. */
  entityConflict: boolean;
}

/**
 * Lexical evidence that an article belongs with a cluster (its title + member titles).
 * `subjects` are what the article side is known to be about beyond the entity list's
 * matches in its title: the merge pass passes a classified cluster's LLM entities, which
 * name companies the list has never heard of ("Osaic Wealth" vs "Proliance Surgeons").
 */
export function lexicalSignals(
  article: { title: string; excerpt?: string | null; subjects?: readonly string[] },
  cluster: { titles: readonly string[]; entities?: readonly string[] },
): LexicalSignals {
  const tokens = tokensOf(article.title);
  let best = 0;
  let sharedTokens = 0;
  for (const title of cluster.titles) {
    const other = tokensOf(title);
    const inter = intersectionSize(tokens, other);
    const union = tokens.size + other.size - inter;
    const j = union ? inter / union : 0;
    if (j > best || (j === best && inter > sharedTokens)) {
      best = j;
      sharedTokens = inter;
    }
  }
  const clusterEntities = [...(cluster.entities ?? []), ...cluster.titles.flatMap(titleEntitiesOf)];
  const articleText = `${article.title}\n${article.excerpt ?? ''}`;
  const sharedEntities = sharedEntityCount(extractEntities(articleText), clusterEntities);
  // Conflict: both sides name known subjects and no subject (or its owner) is shared.
  const ownSubjects = [...titleEntitiesOf(article.title), ...(article.subjects ?? [])];
  let entityConflict = false;
  if (ownSubjects.length > 0 && clusterEntities.length > 0) {
    const theirs = affiliatedKeys(clusterEntities);
    entityConflict = ![...affiliatedKeys(ownSubjects)].some((k) => theirs.has(k));
  }
  return { jaccard: best, sharedTokens, sharedEntities, entityConflict };
}

/** SPEC §5.4 rules plus the two guards; null means "not the same story". */
export function matchRule(
  s: LexicalSignals,
  similarity: number | null,
  t: ClusterThresholds,
): MatchRule | null {
  const tokensOk = s.sharedTokens >= LEXICAL.minSharedTokens && !s.entityConflict;
  const entitiesOk = s.sharedEntities >= LEXICAL.assistEntities && !s.entityConflict;
  if (similarity !== null) {
    if (similarity >= t.high) return 'semantic';
    // Shared entities only assist when the headlines also share a word: two posts from the
    // same company's blog (IBM, Hugging Face) share both entities and nothing else.
    const assisted =
      (tokensOk && s.jaccard >= LEXICAL.assistJaccard) || (entitiesOk && s.sharedTokens >= 1);
    return similarity >= t.low && assisted ? 'semantic+lexical' : null;
  }
  if (!tokensOk) return null;
  if (s.jaccard >= LEXICAL.joinJaccard) return 'lexical';
  if (s.jaccard >= LEXICAL.assistJaccard && entitiesOk) return 'lexical';
  return null;
}

/** Pure rule application: the best passing candidate, or null (→ new cluster). */
export function chooseCluster(
  article: { title: string; excerpt?: string | null; hasEmbedding: boolean },
  candidates: readonly ClusterCandidate[],
  t: ClusterThresholds,
): MatchDecision | null {
  let best: (MatchDecision & { score: number; sources: number }) | null = null;
  for (const c of candidates) {
    const signals = lexicalSignals(article, {
      titles: [c.title, ...c.memberTitles],
      entities: c.entities,
    });
    const similarity = article.hasEmbedding ? c.similarity : null;
    const rule = matchRule(signals, similarity, t);
    if (!rule) continue;
    // Semantic matches outrank lexical ones; among lexical ones the higher Jaccard wins;
    // an exact tie goes to the cluster more outlets already cover.
    const score = similarity !== null ? 1 + similarity : signals.jaccard;
    const sources = c.sourceCount ?? 1;
    if (!best || score > best.score || (score === best.score && sources > best.sources)) {
      best = {
        clusterId: c.id,
        rule,
        similarity,
        jaccard: signals.jaccard,
        sharedEntities: signals.sharedEntities,
        score,
        sources,
      };
    }
  }
  if (!best) return null;
  const { score: _score, sources: _sources, ...decision } = best;
  return decision;
}

/**
 * OR-query of headline words for the full-text candidate search. Words stay unstemmed:
 * to_tsquery('english', …) stems them the same way search_tsv was built.
 */
export function tsQueryFor(title: string): string | null {
  const words = new Set<string>();
  for (const word of titleWords(title)) {
    for (const part of word.split(/[^a-z0-9]+/)) {
      if (part.length >= 2 && words.size < MAX_QUERY_WORDS) words.add(part);
    }
  }
  return words.size ? [...words].join(' | ') : null;
}

const vectorLiteral = (v: readonly number[]) => `[${v.join(',')}]`;

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** Takes the advisory lock that serializes cluster assignment and merging. */
export async function lockClustering(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${CLUSTER_LOCK_KEY})`);
}

/**
 * Clusters updated in the last 72 h that might hold the same story: nearest centroids
 * plus full-text matches on the headline. `excludeId` leaves out the asking cluster
 * (the merge pass searches with a cluster's own title and centroid).
 */
export async function findCandidates(
  tx: Tx,
  article: { title: string; embedding: number[] | null; excludeId?: string },
  now: Date,
): Promise<ClusterCandidate[]> {
  const since = new Date(now.getTime() - CLUSTER_WINDOW_HOURS * 3_600_000);
  const vec = article.embedding ? vectorLiteral(article.embedding) : null;
  const exclude = article.excludeId ? sql`and c.id <> ${article.excludeId}::uuid` : sql``;
  const ids = new Set<string>();

  if (vec) {
    await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
    const { rows } = await tx.execute<{ id: string }>(sql`
      select c.id::text as id from clusters c
      where c.last_updated_at > ${since} and c.centroid is not null ${exclude}
      order by c.centroid <=> ${vec}::vector
      limit ${SEMANTIC_CANDIDATES}`);
    rows.forEach((r) => ids.add(r.id));
  }
  const query = tsQueryFor(article.title);
  if (query) {
    const { rows } = await tx.execute<{ id: string }>(sql`
      select c.id::text as id
      from clusters c, to_tsquery('english', ${query}) q
      where c.last_updated_at > ${since} and c.search_tsv @@ q ${exclude}
      order by ts_rank(c.search_tsv, q) desc
      limit ${LEXICAL_CANDIDATES}`);
    rows.forEach((r) => ids.add(r.id));
  }
  if (ids.size === 0) return [];

  const { rows } = await tx.execute<{
    id: string;
    title: string;
    entities: string[];
    similarity: number | null;
    member_titles: string[] | null;
    source_count: number;
    article_count: number;
    first_seen_at: Date | string;
    classified: boolean;
  }>(sql`
    select c.id::text as id, c.title, c.entities, c.source_count, c.article_count,
      c.first_seen_at, c.classified_at is not null as classified,
      -- The weaker of centroid and closest-member similarity: a centroid that drifted
      -- towards generic tech news can't attract an article on its own, and one close
      -- member can't pull in a story far from the cluster's centre.
      case when ${vec}::vector is null or c.centroid is null then null
           else least(1 - (c.centroid <=> ${vec}::vector),
                      coalesce((select max(1 - (m.embedding <=> ${vec}::vector))
                                from articles m
                                where m.cluster_id = c.id and m.embedding is not null), 0))
      end as similarity,
      (select array_agg(t.title) from (
         select a.title from articles a where a.cluster_id = c.id
         order by a.fetched_at desc limit ${MEMBER_TITLES}) t) as member_titles
    from clusters c
    where c.id in (${sql.join(
      [...ids].map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    entities: r.entities ?? [],
    memberTitles: r.member_titles ?? [],
    similarity: r.similarity === null ? null : Number(r.similarity),
    sourceCount: Number(r.source_count),
    articleCount: Number(r.article_count),
    firstSeenAt: new Date(r.first_seen_at),
    classified: Boolean(r.classified),
  }));
}

/**
 * Recomputes a cluster from its members: representative (content ok → most central
 * headline, nudged by source weight → earliest), title, distinct-outlet source_count, source_ids, centroid (mean of
 * member vectors), article_count, earliest_published_at, first_seen_at (earliest member
 * fetch, so merged and re-clustered stories keep their age), search_text, and bumps
 * content_version once ≥3 new outlets joined since the last bump.
 */
export async function refreshCluster(tx: Tx, clusterId: string, now: Date): Promise<void> {
  await tx.execute(sql`
    with m as (
      select a.id, a.source_id, a.outlet_domain, a.title, a.published_at, a.fetched_at,
             a.embedding, a.content_status, s.weight
      from articles a join sources s on s.id = a.source_id
      where a.cluster_id = ${clusterId}::uuid
    ), cen as (
      select avg(embedding) as centroid from m
    ), rep as (
      -- The most central headline (closest to the centroid), nudged towards trusted outlets:
      -- a newsletter roundup that mentions the story is a poor representative even from a
      -- top outlet. Without vectors every member scores 0.8, i.e. the trusted one wins.
      select m.id, m.title from m, cen
      order by (m.content_status = 'ok') desc,
               coalesce(1 - (m.embedding <=> cen.centroid), 0.8) + 0.1 * m.weight desc,
               coalesce(m.published_at, m.fetched_at) asc, m.id asc
      limit 1
    ), agg as (
      select count(*)::int as article_count,
             count(distinct coalesce(outlet_domain, 'source:' || source_id))::int as source_count,
             array_agg(distinct source_id) as source_ids,
             min(coalesce(published_at, fetched_at)) as earliest,
             min(fetched_at) as first_fetched,
             (select centroid from cen) as centroid,
             string_agg(distinct title, ' · ') as titles
      from m
    )
    update clusters c set
      representative_article_id = rep.id,
      title = rep.title,
      article_count = agg.article_count,
      source_count = agg.source_count,
      source_ids = agg.source_ids,
      earliest_published_at = agg.earliest,
      first_seen_at = least(c.first_seen_at, agg.first_fetched),
      centroid = agg.centroid,
      last_updated_at = ${now},
      content_version = case when agg.source_count - c.version_source_count >= 3
                             then c.content_version + 1 else c.content_version end,
      version_source_count = case when agg.source_count - c.version_source_count >= 3
                                  then agg.source_count else c.version_source_count end,
      search_text = left(concat_ws(' ', rep.title, agg.titles, array_to_string(c.entities, ' ')), 4000)
    from agg, rep
    where c.id = ${clusterId}::uuid`);
}

export interface ClusterOutcome {
  clusterId: string;
  action: 'created' | 'joined' | 'existing';
  decision?: MatchDecision;
}

/** Assigns one article to a cluster (idempotent: already-clustered articles are skipped). */
export async function clusterArticle(
  articleId: number,
  opts: { now?: Date; thresholds?: ClusterThresholds } = {},
): Promise<ClusterOutcome> {
  const now = opts.now ?? new Date();
  const thresholds = opts.thresholds ?? clusterThresholds();
  return getDb().transaction(async (tx) => {
    await lockClustering(tx);
    const [a] = await tx
      .select({
        id: articles.id,
        title: articles.title,
        excerpt: articles.excerpt,
        embedding: articles.embedding,
        clusterId: articles.clusterId,
        fetchedAt: articles.fetchedAt,
        defaultCategory: sources.defaultCategory,
      })
      .from(articles)
      .innerJoin(sources, eq(articles.sourceId, sources.id))
      .where(eq(articles.id, articleId));
    if (!a) throw new NotFoundError(`article ${articleId} not found`);
    if (a.clusterId) return { clusterId: a.clusterId, action: 'existing' as const };

    const candidates = await findCandidates(tx, a, now);
    const decision = chooseCluster(
      { title: a.title, excerpt: a.excerpt, hasEmbedding: !!a.embedding },
      candidates,
      thresholds,
    );
    const heuristic = extractEntities(`${a.title}\n${a.excerpt ?? ''}`);

    let clusterId: string;
    if (decision) {
      clusterId = decision.clusterId;
      // Unclassified clusters accumulate heuristic entities from their members.
      const [c] = await tx
        .select({ entities: clusters.entities, classifiedAt: clusters.classifiedAt })
        .from(clusters)
        .where(eq(clusters.id, clusterId));
      if (c && !c.classifiedAt && heuristic.length) {
        await tx
          .update(clusters)
          .set({ entities: normalizeEntities([...c.entities, ...heuristic]) })
          .where(eq(clusters.id, clusterId));
      }
    } else {
      const [created] = await tx
        .insert(clusters)
        .values({
          title: a.title,
          category: a.defaultCategory,
          entities: normalizeEntities(heuristic),
          firstSeenAt: a.fetchedAt < now ? a.fetchedAt : now,
          lastUpdatedAt: now,
          representativeArticleId: a.id,
        })
        .returning({ id: clusters.id });
      clusterId = created!.id;
    }
    await tx.update(articles).set({ clusterId }).where(eq(articles.id, a.id));
    await refreshCluster(tx, clusterId, now);
    return decision
      ? { clusterId, action: 'joined' as const, decision }
      : { clusterId, action: 'created' as const };
  });
}
