import { addDays } from '../../shared/time';
import { httpGetJson } from '../../util/http';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, makeExcerpt, num, sanitizeDate } from './common';

/**
 * Hugging Face Daily Papers (research). Top N per day by upvotes; never raw arXiv RSS.
 * Endpoint verified 2026-12-03: GET /api/daily_papers?date=YYYY-MM-DD&limit≤100.
 * The API rejects future dates, so "today" is the UTC date.
 */

interface DailyPaper {
  paper: {
    id: string;
    title?: string;
    summary?: string;
    upvotes?: number;
    publishedAt?: string;
    submittedOnDailyAt?: string;
  };
  title?: string;
  summary?: string;
  thumbnail?: string;
  numComments?: number;
  publishedAt?: string;
}

export const fetchHfPapers: Fetcher = async ({ source, now }) => {
  const topN = typeof source.config.topN === 'number' ? source.config.topN : 10;
  const minUpvotes = typeof source.config.minUpvotes === 'number' ? source.config.minUpvotes : 0;
  const todayUtc = now.toISOString().slice(0, 10);
  const dates = [todayUtc, addDays(todayUtc, -1)];

  const pages = await Promise.all(
    dates.map((date) =>
      httpGetJson<DailyPaper[]>(`${source.url}?date=${date}&limit=100`).catch(
        () => [] as DailyPaper[],
      ),
    ),
  );
  const byId = new Map<string, DailyPaper>();
  for (const p of pages.flat()) if (p?.paper?.id) byId.set(p.paper.id, p);

  const ranked = [...byId.values()]
    .filter((p) => num(p.paper.upvotes) >= minUpvotes)
    .sort((a, b) => num(b.paper.upvotes) - num(a.paper.upvotes))
    .slice(0, topN);

  const items: FetchedItem[] = ranked.map((p) => ({
    url: `https://huggingface.co/papers/${p.paper.id}`,
    title: cleanTitle(p.paper.title ?? p.title),
    excerpt: makeExcerpt(p.paper.summary ?? p.summary),
    imageUrl: p.thumbnail ?? null,
    publishedAt: sanitizeDate(p.paper.submittedOnDailyAt ?? p.publishedAt, now),
    outlet: 'Hugging Face Papers',
    outletDomain: 'huggingface.co',
    contentText: p.paper.summary ?? p.summary ?? null,
    engagement: {
      hf: { upvotes: num(p.paper.upvotes), paperId: p.paper.id, comments: num(p.numComments) },
    },
  }));
  return { items: items.filter((i) => i.title) };
};

/**
 * Current upvotes/comments of every daily paper listed on the given UTC dates
 * (engagement refresh). A date the API rejects contributes nothing.
 */
export async function fetchHfPaperCounts(
  baseUrl: string,
  dates: readonly string[],
): Promise<Map<string, { upvotes: number; comments: number }>> {
  const pages = await Promise.all(
    dates.map((date) =>
      httpGetJson<DailyPaper[]>(`${baseUrl}?date=${date}&limit=100`).catch(
        () => [] as DailyPaper[],
      ),
    ),
  );
  const counts = new Map<string, { upvotes: number; comments: number }>();
  for (const p of pages.flat()) {
    if (p?.paper?.id) {
      counts.set(p.paper.id, { upvotes: num(p.paper.upvotes), comments: num(p.numComments) });
    }
  }
  return counts;
}
