import { httpGetJson } from '../../util/http';
import { mapLimit } from '../../util/concurrency';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, makeExcerpt, num, sanitizeDate } from './common';

/**
 * Hacker News. Primary: Algolia (front page + last-24h stories above a points floor,
 * url/points/comments in one call). Fallback: the official Firebase API.
 * Each story's article URL is the TARGET url so it merges with publisher coverage;
 * Ask/Show HN posts without a URL link to the HN thread (and are never extracted).
 */

interface AlgoliaHit {
  objectID: string;
  title?: string | null;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string;
  story_text?: string | null;
  author?: string;
}

interface FirebaseItem {
  id: number;
  type?: string;
  title?: string;
  url?: string;
  score?: number;
  descendants?: number;
  time?: number;
  text?: string;
  dead?: boolean;
  deleted?: boolean;
}

const ALGOLIA = 'https://hn.algolia.com/api/v1';
const FIREBASE = 'https://hacker-news.firebaseio.com/v0';
const hnThread = (id: string | number) => `https://news.ycombinator.com/item?id=${id}`;

function toItem(
  id: string,
  title: string | null | undefined,
  url: string | null | undefined,
  points: number,
  comments: number,
  created: Date | string | number | null | undefined,
  text: string | null | undefined,
  now: Date,
): FetchedItem | null {
  const clean = cleanTitle(title);
  if (!clean) return null;
  const isSelfPost = !url;
  return {
    url: url || hnThread(id),
    title: clean,
    excerpt: isSelfPost ? makeExcerpt(text) : null,
    publishedAt: sanitizeDate(created, now),
    outlet: isSelfPost ? 'Hacker News' : null,
    engagement: { hn: { id: Number(id), points, comments } },
    noExtract: isSelfPost,
  };
}

async function viaAlgolia(minPoints: number, now: Date): Promise<FetchedItem[]> {
  const since = Math.floor(now.getTime() / 1000) - 24 * 3600;
  const [front, recent] = await Promise.all([
    httpGetJson<{ hits: AlgoliaHit[] }>(`${ALGOLIA}/search?tags=front_page&hitsPerPage=50`),
    httpGetJson<{ hits: AlgoliaHit[] }>(
      `${ALGOLIA}/search_by_date?tags=story&numericFilters=${encodeURIComponent(
        `points>${minPoints},created_at_i>${since}`,
      )}&hitsPerPage=100`,
    ),
  ]);
  const byId = new Map<string, AlgoliaHit>();
  for (const hit of [...front.hits, ...recent.hits]) byId.set(hit.objectID, hit);
  return [...byId.values()]
    .map((h) =>
      toItem(
        h.objectID,
        h.title,
        h.url,
        num(h.points),
        num(h.num_comments),
        h.created_at,
        h.story_text,
        now,
      ),
    )
    .filter((x): x is FetchedItem => x !== null);
}

async function viaFirebase(limit: number, now: Date): Promise<FetchedItem[]> {
  const ids = (await httpGetJson<number[]>(`${FIREBASE}/topstories.json`)).slice(0, limit);
  const items = await mapLimit(ids, 4, (id) =>
    httpGetJson<FirebaseItem | null>(`${FIREBASE}/item/${id}.json`).catch(() => null),
  );
  return items
    .filter((it): it is FirebaseItem => !!it && it.type === 'story' && !it.dead && !it.deleted)
    .map((it) =>
      toItem(
        String(it.id),
        it.title,
        it.url,
        num(it.score),
        num(it.descendants),
        (it.time ?? 0) * 1000,
        it.text,
        now,
      ),
    )
    .filter((x): x is FetchedItem => x !== null);
}

export const fetchHackerNews: Fetcher = async ({ source, now, log }) => {
  const minPoints = typeof source.config.minPoints === 'number' ? source.config.minPoints : 40;
  try {
    return { items: await viaAlgolia(minPoints, now) };
  } catch (err) {
    log.warn({ err }, 'Algolia HN failed, falling back to Firebase');
    const items = await viaFirebase(Math.min(source.maxItemsPerRun, 40), now);
    return { items, warnings: ['algolia unavailable; used Firebase fallback'] };
  }
};

export interface HnCounts {
  points: number;
  comments: number;
}

/** Stories per Algolia lookup: `tags=story,(story_1,…,story_50)`. */
const HN_BATCH = 50;

/**
 * Current points/comments of known stories (engagement refresh, SPEC §5.6): one Algolia
 * query per 50 ids, falling back to the Firebase item API for a batch Algolia can't serve.
 * Stories that are gone (dead/deleted) are simply missing from the result.
 */
export async function fetchHnCounts(
  ids: readonly number[],
): Promise<{ counts: Map<number, HnCounts>; warnings: string[] }> {
  const counts = new Map<number, HnCounts>();
  const warnings: string[] = [];
  for (let i = 0; i < ids.length; i += HN_BATCH) {
    const batch = ids.slice(i, i + HN_BATCH);
    try {
      const tags = `story,(${batch.map((id) => `story_${id}`).join(',')})`;
      const res = await httpGetJson<{ hits: AlgoliaHit[] }>(
        `${ALGOLIA}/search?tags=${encodeURIComponent(tags)}&hitsPerPage=${batch.length}` +
          '&attributesToRetrieve=objectID,points,num_comments&attributesToHighlight=',
      );
      for (const h of res.hits) {
        counts.set(Number(h.objectID), { points: num(h.points), comments: num(h.num_comments) });
      }
    } catch {
      warnings.push(`Algolia lookup failed for ${batch.length} stories; used Firebase`);
      const items = await mapLimit(batch, 4, (id) =>
        httpGetJson<FirebaseItem | null>(`${FIREBASE}/item/${id}.json`).catch(() => null),
      );
      for (const it of items) {
        if (it && !it.dead && !it.deleted) {
          counts.set(it.id, { points: num(it.score), comments: num(it.descendants) });
        }
      }
    }
  }
  return { counts, warnings };
}
