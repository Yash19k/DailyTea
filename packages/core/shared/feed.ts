/**
 * Feed, story and Top 5 read models as the web app receives them (client-safe: types and
 * constants only). Dates are ISO strings so the same shapes travel through JSON APIs and
 * server → client component props.
 */
import { categoryFromSlug, type Category } from './categories';
import type { EngagementPoint, ReactionCounts, Reactor } from './domain';
import type { AiSummary } from './summary';

export const FEED_WINDOWS = ['6h', '24h', '7d'] as const;
export type FeedWindow = (typeof FEED_WINDOWS)[number];
export const FEED_WINDOW_HOURS: Record<FeedWindow, number> = { '6h': 6, '24h': 24, '7d': 168 };
export const DEFAULT_FEED_WINDOW: FeedWindow = '24h';
/** Searches look further back unless a window is chosen explicitly. */
export const DEFAULT_SEARCH_WINDOW: FeedWindow = '7d';

export const FEED_SORTS = ['hot', 'new', 'covered'] as const;
export type FeedSort = (typeof FEED_SORTS)[number];
export const FEED_SORT_LABELS: Record<FeedSort, string> = {
  hot: 'Hot',
  new: 'New',
  covered: 'Most covered',
};

export const FEED_PAGE_SIZE = 20;
/** SPEC §8.3: excerpts shown publicly are at most this many words. */
export const EXCERPT_MAX_WORDS = 30;
/** Favicons shown on a card before "+N". */
export const CARD_MAX_OUTLETS = 4;

/** Filters as they appear in the URL (`?category=ai&window=6h&sort=new&q=…`). */
export interface FeedFilters {
  /** Category slug (`ai`, `security`, …) or undefined for All. */
  category?: string;
  window: FeedWindow;
  sort: FeedSort;
  q?: string;
  entity?: string;
}

export interface OutletRef {
  /** Display name ("TechCrunch"). */
  name: string;
  /** Hostname for the favicon ("techcrunch.com"). */
  domain: string;
}

export interface StoryCardData {
  id: string;
  title: string;
  category: Category;
  /** When the story broke: earliest publish time, but never > 6 h before we first saw it. */
  storyAt: string;
  updatedAt: string;
  sourceCount: number;
  /** Up to CARD_MAX_OUTLETS outlets, most authoritative first. */
  outlets: OutletRef[];
  hotDisplay: number;
  whyHot: string[];
  /** The representative article: link to the original, its outlet and ≤30-word excerpt. */
  url: string;
  outlet: string;
  outletDomain: string;
  excerpt: string | null;
  /** The story's picture (a covering outlet's own thumbnail), with that outlet for credit. */
  image: StoryImage | null;
  /** What the share button adds to the headline and link (SPEC §9), when it exists yet. */
  share: StoryShare;
  /** Group reactions (SPEC §11.2). */
  reactions: ReactionCounts;
}

export interface StoryImage {
  /** https URL on the outlet's own server; shown as-is (no proxy), without a referrer. */
  url: string;
  /** The outlet the picture comes from ("TechCrunch"). */
  credit: string;
}

export interface StoryShare {
  /** The share picker's hook, else the cached WhatsApp blurb. */
  hook: string | null;
  /** The first two cached TL;DR bullets. */
  bullets: string[];
}

/** The latest "Posted it to the group" record of a story. */
export interface LastShared {
  nickname: string | null;
  at: string;
}

export interface FeedPage {
  items: StoryCardData[];
  nextCursor: string | null;
}

export interface StorySource {
  articleId: number;
  title: string;
  url: string;
  outlet: string;
  domain: string;
  publishedAt: string | null;
  /** Feed the article came from ("Hacker News", "Google News", "TechCrunch"). */
  via: string;
  representative: boolean;
}

export interface StoryDiscussion {
  platform: 'hn' | 'lobsters' | 'bluesky' | 'hf';
  label: string;
  url: string;
  /** "245 pts · 120 comments" */
  stats: string | null;
}

export interface StoryDetail extends StoryCardData {
  firstSeenAt: string;
  entities: string[];
  tags: string[];
  contentVersion: number;
  isPromotional: boolean;
  sources: StorySource[];
  discussions: StoryDiscussion[];
  /** Engagement/coverage snapshots from the refresh job, oldest first (≤ 12). */
  history: EngagementPoint[];
  related: StoryCardData[];
  /** Summaries cached for the current content version, so the page can show them at once. */
  summaries: AiSummary[];
  lastShared: LastShared | null;
  /** Who reacted, latest first. */
  reactors: Reactor[];
}

export interface TopPick {
  rank: number;
  story: StoryCardData;
  hook: string | null;
  /** The most recent "posted it to the group" record. */
  lastShared: LastShared | null;
}

export interface Top5 {
  picks: TopPick[];
  /** `picks`: today's share-picker snapshot; `hot`: hottest eligible stories (no snapshot yet). */
  basis: 'picks' | 'hot';
  snapshotAt: string | null;
}

export interface FeedMeta {
  /** Last successful ingest or rank run. */
  updatedAt: string | null;
}

export type SourceHealthStatus = 'ok' | 'quiet' | 'empty' | 'skipped' | 'failing' | 'disabled';

export interface SourceHealth {
  slug: string;
  name: string;
  type: string;
  homepage: string | null;
  weight: number;
  official: boolean;
  status: SourceHealthStatus;
  lastFetchedAt: string | null;
  lastItemCount: number | null;
  articles24h: number;
  note: string | null;
}

// ── URL filters (lenient: anything invalid falls back to the default) ──────────

export const FEED_QUERY_MAX = 100;
export const FEED_ENTITY_MAX = 80;

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function param(src: ParamSource, key: string): string | undefined {
  const v = src instanceof URLSearchParams ? src.get(key) : src[key];
  const one = Array.isArray(v) ? v[0] : v;
  return one?.trim() || undefined;
}

export const isFeedWindow = (v: unknown): v is FeedWindow =>
  typeof v === 'string' && (FEED_WINDOWS as readonly string[]).includes(v);
export const isFeedSort = (v: unknown): v is FeedSort =>
  typeof v === 'string' && (FEED_SORTS as readonly string[]).includes(v);

/** Default window: 24 h for browsing, 7 d when searching. */
export const defaultWindowFor = (q: string | undefined): FeedWindow =>
  q ? DEFAULT_SEARCH_WINDOW : DEFAULT_FEED_WINDOW;

export function parseFeedFilters(src: ParamSource): FeedFilters {
  const category = param(src, 'category');
  const q = param(src, 'q')?.slice(0, FEED_QUERY_MAX);
  const entity = param(src, 'entity')?.slice(0, FEED_ENTITY_MAX);
  const window = param(src, 'window');
  const sort = param(src, 'sort');
  return {
    ...(category && categoryFromSlug(category) ? { category } : {}),
    window: isFeedWindow(window) ? window : defaultWindowFor(q),
    sort: isFeedSort(sort) ? sort : 'hot',
    ...(q ? { q } : {}),
    ...(entity ? { entity } : {}),
  };
}

/** The query string for `filters`, leaving out defaults (`''` for the plain home page). */
export function feedFiltersToQuery(f: FeedFilters): string {
  const p = new URLSearchParams();
  if (f.category) p.set('category', f.category);
  if (f.q) p.set('q', f.q);
  if (f.entity) p.set('entity', f.entity);
  if (f.window !== defaultWindowFor(f.q)) p.set('window', f.window);
  if (f.sort !== 'hot') p.set('sort', f.sort);
  const qs = p.toString();
  return qs ? `?${qs}` : '';
}

/** Stable key for caches (`feed:ai|24h|hot||`). */
export const feedFiltersKey = (f: FeedFilters): string =>
  [f.category ?? '', f.window, f.sort, f.q ?? '', f.entity ?? ''].join('|');
