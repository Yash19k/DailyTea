import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { reactorsOf } from '../group/reactions';
import { lastSharesOf } from '../group/shares';
import { resolveMergedClusterId } from '../pipeline/merge';
import {
  compactNumber,
  type Engagement,
  type EngagementPoint,
  type HotComponents,
  type StoryCardData,
  type StoryDetail,
  type StoryDiscussion,
  type StorySource,
} from '../shared';
import { cachedSummaries } from '../summaries/service';
import { ARTICLE_DOMAIN, cardsById, selectCards, toCard } from './cards';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isStoryId = (id: string): boolean => UUID_RE.test(id);

/** Member articles listed on a story page (a 40-outlet story lists the first 40). */
const MAX_SOURCES = 40;
export const RELATED_LIMIT = 5;
const RELATED_WINDOW_DAYS = 7;
/**
 * Nearest centroids only count as related above this cosine similarity (Gemini puts
 * unrelated tech headlines around 0.65–0.75).
 */
export const RELATED_MIN_SIMILARITY = 0.72;

export type StoryLookup =
  { kind: 'story'; story: StoryDetail } | { kind: 'merged'; id: string } | { kind: 'missing' };

type DetailRow = {
  first_seen_at: Date | string;
  entities: string[] | null;
  tags: string[] | null;
  content_version: number;
  is_promotional: boolean;
  hot_components: HotComponents | null;
  has_centroid: boolean;
};

type SourceRow = {
  id: number;
  title: string;
  url: string;
  outlet: string;
  domain: string | null;
  published_at: Date | string | null;
  via: string;
  representative: boolean;
  engagement: Engagement | null;
};

const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();
const plural = (n: number, one: string, many: string) =>
  `${compactNumber(n)} ${n === 1 ? one : many}`;

/** at://did:plc:x/app.bsky.feed.post/rkey → https://bsky.app/profile/did:plc:x/post/rkey */
export function blueskyPostUrl(uri: string): string | null {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(uri);
  return m ? `https://bsky.app/profile/${m[1]}/post/${m[2]}` : null;
}

/** Where people are talking about the story (one entry per thread, biggest first). */
export function discussionsOf(engagements: readonly (Engagement | null)[]): StoryDiscussion[] {
  const out: Array<StoryDiscussion & { weight: number }> = [];
  const seen = new Set<string>();
  const add = (d: StoryDiscussion, weight: number) => {
    if (seen.has(d.url)) return;
    seen.add(d.url);
    out.push({ ...d, weight });
  };
  for (const e of engagements) {
    if (!e) continue;
    if (e.hn?.id) {
      add(
        {
          platform: 'hn',
          label: 'Hacker News',
          url: `https://news.ycombinator.com/item?id=${e.hn.id}`,
          stats: `${plural(e.hn.points, 'pt', 'pts')} · ${plural(e.hn.comments, 'comment', 'comments')}`,
        },
        e.hn.points + 2 * e.hn.comments,
      );
    }
    if (e.lobsters?.id) {
      add(
        {
          platform: 'lobsters',
          label: 'Lobsters',
          url: `https://lobste.rs/s/${encodeURIComponent(e.lobsters.id)}`,
          stats: `${plural(e.lobsters.score, 'pt', 'pts')} · ${plural(e.lobsters.comments, 'comment', 'comments')}`,
        },
        e.lobsters.score + 2 * e.lobsters.comments,
      );
    }
    const bskyUrl = e.bsky?.uris?.map(blueskyPostUrl).find((u) => u !== null);
    if (e.bsky && bskyUrl) {
      add(
        {
          platform: 'bluesky',
          label: 'Bluesky',
          url: bskyUrl,
          stats: `${plural(e.bsky.reposts, 'repost', 'reposts')} · ${plural(e.bsky.likes, 'like', 'likes')}`,
        },
        e.bsky.likes + 3 * e.bsky.reposts,
      );
    }
    if (e.hf?.paperId) {
      add(
        {
          platform: 'hf',
          label: 'Hugging Face Papers',
          url: `https://huggingface.co/papers/${encodeURIComponent(e.hf.paperId)}`,
          stats: plural(e.hf.upvotes, 'upvote', 'upvotes'),
        },
        5 * e.hf.upvotes,
      );
    }
  }
  return out.sort((a, b) => b.weight - a.weight).map(({ weight: _w, ...d }) => d);
}

/** Nearest cluster centroids from the last week; shared entities when there are no vectors. */
export async function relatedStories(
  id: string,
  opts: { hasCentroid: boolean; entities: readonly string[]; now?: Date },
): Promise<StoryCardData[]> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - RELATED_WINDOW_DAYS * 86_400_000);
  const db = getDb();
  if (opts.hasCentroid) {
    const ids = await db.transaction(async (tx) => {
      // Filtered HNSW scans need iterative scanning to return k rows (pgvector ≥ 0.8).
      await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
      const { rows } = await tx.execute<{ id: string; sim: number }>(sql`
        with target as (select centroid from clusters where id = ${id}::uuid)
        select c.id::text as id, 1 - (c.centroid <=> t.centroid) as sim
        from clusters c, target t
        where c.id <> ${id}::uuid and c.centroid is not null and c.is_tech_relevant
          and c.first_seen_at >= ${since}
        order by c.centroid <=> t.centroid
        limit ${RELATED_LIMIT * 2}`);
      return rows.filter((r) => r.sim >= RELATED_MIN_SIMILARITY).map((r) => r.id);
    });
    return cardsById(ids.slice(0, RELATED_LIMIT));
  }
  if (opts.entities.length === 0) return [];
  // Arrays travel as JSON (drizzle would expand a JS array into a parameter list).
  const entities = () =>
    sql`array(select jsonb_array_elements_text(${JSON.stringify(opts.entities)}::jsonb))`;
  const rows = await selectCards({
    where: sql`c.id <> ${id}::uuid and c.is_tech_relevant and c.first_seen_at >= ${since}
      and c.entities && ${entities()}`,
    order: sql`cardinality(array(select unnest(c.entities) intersect
      select unnest(${entities()}))) desc, c.hot_score desc, c.id`,
    limit: RELATED_LIMIT,
  });
  return rows.map(toCard);
}

/** A story page: the card plus every covering source, discussions, history and related. */
export async function getStory(id: string, now: Date = new Date()): Promise<StoryLookup> {
  if (!isStoryId(id)) return { kind: 'missing' };
  const db = getDb();
  const [card] = await selectCards({ where: sql`c.id = ${id}::uuid`, order: sql`c.id`, limit: 1 });
  if (!card) {
    const into = await resolveMergedClusterId(id);
    return into ? { kind: 'merged', id: into } : { kind: 'missing' };
  }

  const [detail, sources] = await Promise.all([
    db.execute<DetailRow>(sql`
      select c.first_seen_at, c.entities, c.tags, c.content_version, c.is_promotional,
             c.hot_components, c.centroid is not null as has_centroid
      from clusters c where c.id = ${id}::uuid`),
    db.execute<SourceRow>(sql`
      select a.id::int as id, a.title, a.url, coalesce(a.outlet, s.name) as outlet,
             ${ARTICLE_DOMAIN} as domain, a.published_at, a.engagement,
             -- Google News sources are named after their search query: show the service.
             case when s.type = 'google_news' then 'Google News' else s.name end as via,
             a.id = c.representative_article_id as representative
      from articles a
      join sources s on s.id = a.source_id
      join clusters c on c.id = a.cluster_id
      where a.cluster_id = ${id}::uuid
      order by coalesce(a.published_at, a.fetched_at) asc, a.id asc
      limit ${MAX_SOURCES}`),
  ]);
  const d = detail.rows[0];
  if (!d) return { kind: 'missing' };
  const entities = d.entities ?? [];
  const [related, summaries, shared, reactors] = await Promise.all([
    relatedStories(id, { hasCentroid: d.has_centroid, entities, now }),
    cachedSummaries(id, d.content_version),
    lastSharesOf([id]),
    reactorsOf(id),
  ]);

  const history: EngagementPoint[] = Array.isArray(d.hot_components?.history)
    ? d.hot_components.history
    : [];
  return {
    kind: 'story',
    story: {
      ...toCard(card),
      firstSeenAt: iso(d.first_seen_at),
      entities,
      tags: d.tags ?? [],
      contentVersion: d.content_version,
      isPromotional: d.is_promotional,
      sources: sources.rows.map((r): StorySource => ({
        articleId: r.id,
        title: r.title,
        url: r.url,
        outlet: r.outlet,
        domain: r.domain ?? '',
        publishedAt: r.published_at ? iso(r.published_at) : null,
        via: r.via,
        representative: r.representative,
      })),
      discussions: discussionsOf(sources.rows.map((r) => r.engagement)),
      history,
      related,
      summaries,
      lastShared: shared.get(id) ?? null,
      reactors,
    },
  };
}
