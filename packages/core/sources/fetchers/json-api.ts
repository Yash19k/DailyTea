import { httpGetJson } from '../../util/http';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, isWithinAge, makeExcerpt, num, sanitizeDate, str } from './common';

/** Community JSON APIs with low weight: Lobsters (aggregator) and DEV Community. */

interface LobstersStory {
  short_id: string;
  title: string;
  url?: string;
  score?: number;
  comment_count?: number;
  created_at?: string;
  description_plain?: string;
  comments_url?: string;
}

interface DevtoArticle {
  id: number;
  title: string;
  description?: string;
  url: string;
  canonical_url?: string;
  public_reactions_count?: number;
  comments_count?: number;
  published_at?: string;
  cover_image?: string | null;
  social_image?: string | null;
  user?: { name?: string };
  language?: string;
}

export const fetchJsonApi: Fetcher = async ({ source, now }) => {
  const kind = source.config.kind;
  const maxAgeHours =
    typeof source.config.maxAgeHours === 'number' ? source.config.maxAgeHours : 72;

  if (kind === 'lobsters') {
    const stories = await httpGetJson<LobstersStory[]>(source.url);
    const items: FetchedItem[] = [];
    for (const s of stories) {
      const title = cleanTitle(s.title);
      const url = str(s.url) ?? s.comments_url;
      if (!title || !url) continue;
      const publishedAt = sanitizeDate(s.created_at, now);
      if (!isWithinAge(publishedAt, now, maxAgeHours)) continue;
      items.push({
        url,
        title,
        excerpt: makeExcerpt(s.description_plain),
        publishedAt,
        outlet: str(s.url) ? null : 'Lobsters',
        engagement: {
          lobsters: { score: num(s.score), comments: num(s.comment_count), id: s.short_id },
        },
        noExtract: !str(s.url),
      });
    }
    return { items };
  }

  if (kind === 'devto') {
    const articles = await httpGetJson<DevtoArticle[]>(source.url);
    const items: FetchedItem[] = [];
    for (const a of articles) {
      const title = cleanTitle(a.title);
      if (!title || !a.url) continue;
      const publishedAt = sanitizeDate(a.published_at, now);
      if (!isWithinAge(publishedAt, now, maxAgeHours)) continue;
      items.push({
        // Cross-posts point canonical_url at the author's blog: use it as the identity.
        url: str(a.canonical_url) ?? a.url,
        title,
        excerpt: makeExcerpt(a.description),
        author: a.user?.name ?? null,
        imageUrl: a.cover_image ?? a.social_image ?? null,
        publishedAt,
        engagement: {
          devto: {
            reactions: num(a.public_reactions_count),
            comments: num(a.comments_count),
            id: a.id,
          },
        },
        lang: a.language ?? null,
      });
    }
    return { items };
  }

  throw new Error(`json_api source ${source.slug} has unknown config.kind "${String(kind)}"`);
};
