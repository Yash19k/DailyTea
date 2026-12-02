import { AtpAgent } from '@atproto/api';
import { getEnv } from '../../env';
import { canonicalizeUrl } from '../../pipeline/canonicalize';
import type { Engagement } from '../../shared/domain';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, makeExcerpt, num, sanitizeDate } from './common';

/**
 * Bluesky = social buzz in place of X. Logs in with an APP PASSWORD (post search needs
 * auth; unauthenticated calls can 403 from cloud IPs). Pulls top posts from the last 24 h
 * for configured queries plus the BLUESKY_WATCHLIST authors, keeps only posts that link
 * out, and aggregates engagement per canonical link. Links with real traction may create
 * a thin article; the rest only add engagement to articles we already have.
 */

interface PostLike {
  uri: string;
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
  indexedAt?: string;
  record?: unknown;
  embed?: unknown;
}

interface ExternalLink {
  uri: string;
  title?: string;
  description?: string;
  thumb?: string;
}

const SKIP_LINK_HOSTS = /(^|\.)(bsky\.app|bsky\.social|go\.bsky\.app|tenor\.com|giphy\.com)$/i;

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

/** Link from an external embed (also inside recordWithMedia), else the first link facet. */
export function extractLink(post: PostLike): ExternalLink | undefined {
  const embed = asRecord(post.embed);
  const media = asRecord(embed?.media);
  const external = asRecord(embed?.external) ?? asRecord(media?.external);
  if (external && typeof external.uri === 'string') {
    return {
      uri: external.uri,
      title: typeof external.title === 'string' ? external.title : undefined,
      description: typeof external.description === 'string' ? external.description : undefined,
      thumb: typeof external.thumb === 'string' ? external.thumb : undefined,
    };
  }
  const record = asRecord(post.record);
  const facets = Array.isArray(record?.facets) ? record.facets : [];
  for (const facet of facets) {
    const features = asRecord(facet)?.features;
    if (!Array.isArray(features)) continue;
    for (const f of features) {
      const feat = asRecord(f);
      if (feat?.$type === 'app.bsky.richtext.facet#link' && typeof feat.uri === 'string') {
        return { uri: feat.uri };
      }
    }
  }
  return undefined;
}

interface Agg {
  link: ExternalLink;
  text: string;
  firstSeen: string | undefined;
  bsky: NonNullable<Engagement['bsky']>;
  posts: Array<{ uri: string; likes: number }>;
}

export const fetchBluesky: Fetcher = async ({ source, now, log }) => {
  const env = getEnv();
  if (!env.BLUESKY_HANDLE || !env.BLUESKY_APP_PASSWORD) {
    return { items: [], skipped: 'BLUESKY_HANDLE / BLUESKY_APP_PASSWORD not set' };
  }
  const agent = new AtpAgent({ service: source.url || 'https://bsky.social' });
  await agent.login({ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD });

  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const posts: PostLike[] = [];
  const warnings: string[] = [];

  for (const q of env.BLUESKY_QUERIES) {
    try {
      const res = await agent.app.bsky.feed.searchPosts({ q, sort: 'top', since, limit: 50 });
      posts.push(...(res.data.posts as PostLike[]));
    } catch (err) {
      log.warn({ err, q }, 'bluesky search failed');
      warnings.push(`search "${q}" failed`);
    }
  }
  for (const actor of env.BLUESKY_WATCHLIST) {
    try {
      const res = await agent.app.bsky.feed.getAuthorFeed({
        actor,
        limit: 30,
        filter: 'posts_no_replies',
      });
      for (const item of res.data.feed) {
        const post = item.post as PostLike;
        if (!post.indexedAt || post.indexedAt >= since) posts.push(post);
      }
    } catch (err) {
      log.warn({ err, actor }, 'bluesky author feed failed');
      warnings.push(`watchlist "${actor}" failed`);
    }
  }

  const minLikes =
    typeof source.config.minLikesForNew === 'number' ? source.config.minLikesForNew : 25;
  const minReposts =
    typeof source.config.minRepostsForNew === 'number' ? source.config.minRepostsForNew : 8;
  const seenPosts = new Set<string>();
  const byLink = new Map<string, Agg>();

  for (const post of posts) {
    if (seenPosts.has(post.uri)) continue;
    seenPosts.add(post.uri);
    const link = extractLink(post);
    if (!link) continue;
    let host = '';
    try {
      host = new URL(link.uri).hostname;
    } catch {
      continue;
    }
    if (SKIP_LINK_HOSTS.test(host)) continue;
    const key = canonicalizeUrl(link.uri);
    if (!key) continue;
    const agg = byLink.get(key) ?? {
      link,
      text: String(asRecord(post.record)?.text ?? ''),
      firstSeen: post.indexedAt,
      bsky: { likes: 0, reposts: 0, replies: 0, quotes: 0, posts: 0, uris: [] },
      posts: [],
    };
    agg.bsky.likes += num(post.likeCount);
    agg.bsky.reposts += num(post.repostCount);
    agg.bsky.replies += num(post.replyCount);
    agg.bsky.quotes += num(post.quoteCount);
    agg.bsky.posts += 1;
    agg.posts.push({ uri: post.uri, likes: num(post.likeCount) });
    if (!agg.link.title && link.title) agg.link = link;
    byLink.set(key, agg);
  }

  const items: FetchedItem[] = [];
  for (const agg of byLink.values()) {
    agg.bsky.uris = agg.posts
      .sort((a, b) => b.likes - a.likes)
      .slice(0, 10)
      .map((p) => p.uri);
    const title = cleanTitle(agg.link.title) || cleanTitle(agg.text.slice(0, 140));
    if (!title) continue;
    const traction = agg.bsky.likes >= minLikes || agg.bsky.reposts >= minReposts;
    items.push({
      url: agg.link.uri,
      title,
      excerpt: makeExcerpt(agg.link.description),
      imageUrl: agg.link.thumb ?? null,
      publishedAt: sanitizeDate(agg.firstSeen, now),
      engagement: { bsky: agg.bsky },
      onlyIfExists: !traction || !agg.link.title,
    });
  }
  items.sort((a, b) => (b.engagement?.bsky?.likes ?? 0) - (a.engagement?.bsky?.likes ?? 0));
  return { items: items.slice(0, Math.max(source.maxItemsPerRun, 1) * 3), warnings };
};

export interface BlueskyPostCounts {
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
}

/** getPosts accepts at most 25 URIs per call. */
const GET_POSTS_BATCH = 25;

/**
 * Current counts of known posts (engagement refresh, SPEC §5.6). Null when no Bluesky
 * credentials are configured; posts that were deleted are missing from the map.
 */
export async function fetchBlueskyPostCounts(
  uris: readonly string[],
  service = 'https://bsky.social',
): Promise<Map<string, BlueskyPostCounts> | null> {
  const env = getEnv();
  if (!env.BLUESKY_HANDLE || !env.BLUESKY_APP_PASSWORD) return null;
  const counts = new Map<string, BlueskyPostCounts>();
  if (uris.length === 0) return counts;
  const agent = new AtpAgent({ service });
  await agent.login({ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD });
  for (let i = 0; i < uris.length; i += GET_POSTS_BATCH) {
    const res = await agent.app.bsky.feed.getPosts({ uris: uris.slice(i, i + GET_POSTS_BATCH) });
    for (const post of res.data.posts as PostLike[]) {
      counts.set(post.uri, {
        likes: num(post.likeCount),
        reposts: num(post.repostCount),
        replies: num(post.replyCount),
        quotes: num(post.quoteCount),
      });
    }
  }
  return counts;
}
