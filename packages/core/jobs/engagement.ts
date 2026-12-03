import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { sources } from '../db/schema';
import type { Engagement } from '../shared/domain';
import { addDays } from '../shared/time';
import { fetchBlueskyPostCounts, fetchHfPaperCounts, fetchHnCounts } from '../sources';
import { errorSummary } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * Engagement refresh (SPEC §5.6), in every 30-minute burst: for clusters first seen in the last 48 h,
 * re-pull HN points/comments (batched Algolia lookups), Bluesky counts of the known post
 * URIs and HF upvotes, then append a point to each cluster's `hot_components.history`
 * (last 12 kept). GitHub "stars today" comes from the hourly GitHub Trending ingest,
 * which updates repos it already has, rather than crawling github.com on every refresh.
 * Each service is refreshed only while its source is enabled; one failing service
 * doesn't stop the others.
 */

export const ENGAGEMENT_WINDOW_HOURS = 48;
export const HISTORY_POINTS = 12;
/** HF daily lists to re-read: the 48 h window spans up to three UTC dates. */
const HF_DAYS = 3;
const HOUR_MS = 3_600_000;

type ArticleRow = {
  id: number;
  engagement: Engagement;
};

export interface EngagementRefreshResult {
  articles: number;
  updated: number;
  hn: { stories: number; found: number; changed: number; skipped?: string; error?: string };
  bsky: { posts: number; found: number; changed: number; skipped?: string; error?: string };
  hf: { papers: number; found: number; changed: number; skipped?: string; error?: string };
  history: number;
  warnings: string[];
}

const max = (a: number | undefined, b: number) => Math.max(a ?? 0, b);

export async function refreshEngagement(
  opts: { now?: Date } = {},
): Promise<EngagementRefreshResult> {
  const now = opts.now ?? new Date();
  const log = getLogger('engagement');
  const db = getDb();
  const since = new Date(now.getTime() - ENGAGEMENT_WINDOW_HOURS * HOUR_MS);

  const enabled = await db
    .select({ type: sources.type, url: sources.url })
    .from(sources)
    .where(eq(sources.enabled, true));
  const sourceUrl = (type: string) => enabled.find((s) => s.type === type)?.url;

  const { rows } = await db.execute<ArticleRow>(sql`
    select a.id::int as id, a.engagement
    from articles a join clusters c on c.id = a.cluster_id
    where c.first_seen_at > ${since}
      and (a.engagement->'hn' is not null or a.engagement->'bsky' is not null
           or a.engagement->'hf' is not null)`);

  const result: EngagementRefreshResult = {
    articles: rows.length,
    updated: 0,
    hn: { stories: 0, found: 0, changed: 0 },
    bsky: { posts: 0, found: 0, changed: 0 },
    hf: { papers: 0, found: 0, changed: 0 },
    history: 0,
    warnings: [],
  };
  const patches = new Map<number, Engagement>();
  const patch = (id: number) => {
    let p = patches.get(id);
    if (!p) patches.set(id, (p = {}));
    return p;
  };

  // ── Hacker News ──
  const hnIds = [
    ...new Set(rows.flatMap((r) => (r.engagement.hn?.id ? [r.engagement.hn.id] : []))),
  ];
  result.hn.stories = hnIds.length;
  if (!sourceUrl('hn')) result.hn.skipped = 'source disabled';
  else if (hnIds.length > 0) {
    try {
      const { counts, warnings } = await fetchHnCounts(hnIds);
      result.warnings.push(...warnings);
      result.hn.found = counts.size;
      for (const r of rows) {
        const hn = r.engagement.hn;
        const fresh = hn ? counts.get(hn.id) : undefined;
        if (!hn || !fresh) continue;
        if (fresh.points !== hn.points || fresh.comments !== hn.comments) {
          patch(r.id).hn = { ...hn, points: fresh.points, comments: fresh.comments };
          result.hn.changed++;
        }
      }
    } catch (err) {
      result.hn.error = errorSummary(err, 300);
      log.warn({ err }, 'HN refresh failed');
    }
  }

  // ── Bluesky ── (sums over the known top posts; never lowers what ingest counted)
  const uris = [...new Set(rows.flatMap((r) => r.engagement.bsky?.uris ?? []))];
  result.bsky.posts = uris.length;
  const bskyService = sourceUrl('bluesky');
  if (!bskyService) result.bsky.skipped = 'source disabled';
  else if (uris.length > 0) {
    try {
      const counts = await fetchBlueskyPostCounts(uris, bskyService);
      if (!counts) result.bsky.skipped = 'BLUESKY_HANDLE / BLUESKY_APP_PASSWORD not set';
      else {
        result.bsky.found = counts.size;
        for (const r of rows) {
          const b = r.engagement.bsky;
          if (!b?.uris?.length) continue;
          const sum = { likes: 0, reposts: 0, replies: 0, quotes: 0 };
          let seen = 0;
          for (const uri of b.uris) {
            const c = counts.get(uri);
            if (!c) continue;
            seen++;
            sum.likes += c.likes;
            sum.reposts += c.reposts;
            sum.replies += c.replies;
            sum.quotes += c.quotes;
          }
          if (seen === 0) continue;
          const next = {
            ...b,
            likes: max(b.likes, sum.likes),
            reposts: max(b.reposts, sum.reposts),
            replies: max(b.replies, sum.replies),
            quotes: max(b.quotes, sum.quotes),
          };
          if (
            next.likes !== b.likes ||
            next.reposts !== b.reposts ||
            next.replies !== b.replies ||
            next.quotes !== b.quotes
          ) {
            patch(r.id).bsky = next;
            result.bsky.changed++;
          }
        }
      }
    } catch (err) {
      result.bsky.error = errorSummary(err, 300);
      log.warn({ err }, 'Bluesky refresh failed');
    }
  }

  // ── Hugging Face daily papers ──
  const paperRows = rows.filter((r) => r.engagement.hf?.paperId);
  result.hf.papers = paperRows.length;
  const hfUrl = sourceUrl('hf_papers');
  if (!hfUrl) result.hf.skipped = 'source disabled';
  else if (paperRows.length > 0) {
    try {
      const today = now.toISOString().slice(0, 10);
      const dates = Array.from({ length: HF_DAYS }, (_, i) => addDays(today, -i));
      const counts = await fetchHfPaperCounts(hfUrl, dates);
      result.hf.found = counts.size;
      for (const r of paperRows) {
        const hf = r.engagement.hf!;
        const fresh = counts.get(hf.paperId!);
        if (!fresh) continue;
        if (fresh.upvotes !== hf.upvotes || fresh.comments !== (hf.comments ?? 0)) {
          patch(r.id).hf = { ...hf, upvotes: fresh.upvotes, comments: fresh.comments };
          result.hf.changed++;
        }
      }
    } catch (err) {
      result.hf.error = errorSummary(err, 300);
      log.warn({ err }, 'HF refresh failed');
    }
  }

  // ── write: merge each article's changed keys over its stored engagement ──
  if (patches.size > 0) {
    const payload = JSON.stringify([...patches].map(([id, p]) => ({ id, patch: p })));
    const updated = await db.execute(sql`
      update articles a set engagement = a.engagement || v.patch
      from jsonb_to_recordset(${payload}::jsonb) as v(id bigint, patch jsonb)
      where a.id = v.id`);
    result.updated = updated.rowCount ?? patches.size;
  }

  // ── history: one point per young cluster, last 12 kept ──
  const history = await db.execute(sql`
    with t as (
      select a.cluster_id,
        sum(coalesce((a.engagement->'hn'->>'points')::numeric, 0))::int as hn,
        sum(coalesce((a.engagement->'hn'->>'comments')::numeric, 0))::int as hnc,
        sum(coalesce((a.engagement->'bsky'->>'likes')::numeric, 0)
          + coalesce((a.engagement->'bsky'->>'reposts')::numeric, 0))::int as bsky,
        sum(coalesce((a.engagement->'gh'->>'starsToday')::numeric, 0))::int as gh,
        sum(coalesce((a.engagement->'hf'->>'upvotes')::numeric, 0))::int as hf
      from articles a join clusters c on c.id = a.cluster_id
      where c.first_seen_at > ${since}
      group by a.cluster_id
    )
    update clusters c set hot_components = jsonb_set(
      c.hot_components, '{history}',
      coalesce((
        select jsonb_agg(h.e order by h.ord) from (
          select e, ord
          from jsonb_array_elements(coalesce(c.hot_components->'history', '[]'::jsonb))
            with ordinality as x(e, ord)
          order by ord desc
          limit ${HISTORY_POINTS - 1}
        ) h), '[]'::jsonb)
      || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           't', ${now.toISOString()}::text, 'sources', c.source_count,
           'hn', nullif(t.hn, 0), 'hnc', nullif(t.hnc, 0), 'bsky', nullif(t.bsky, 0),
           'gh', nullif(t.gh, 0), 'hf', nullif(t.hf, 0)))))
    from t
    where t.cluster_id = c.id`);
  result.history = history.rowCount ?? 0;

  log.info(
    {
      articles: result.articles,
      updated: result.updated,
      hn: result.hn,
      bsky: result.bsky,
      hf: result.hf,
      history: result.history,
    },
    'engagement refreshed',
  );
  return result;
}
