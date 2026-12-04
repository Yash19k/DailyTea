/** Domain types shared by the DB schema, jobs and the web UI. Client-safe. */

export const SOURCE_TYPES = [
  'rss',
  'scrape_list',
  'hn',
  'bluesky',
  'hf_papers',
  'github_trending',
  'google_news',
  'json_api',
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const CONTENT_STATUSES = ['pending', 'ok', 'paywalled', 'blocked', 'failed'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export type SourceRunStatus = 'running' | 'ok' | 'not_modified' | 'empty' | 'error' | 'skipped';

export const SUMMARY_MODES = ['tldr', 'simple', 'why', 'terms', 'whatsapp'] as const;
export type SummaryMode = (typeof SUMMARY_MODES)[number];

export const SUMMARY_MODE_LABELS: Record<SummaryMode, string> = {
  tldr: 'TL;DR',
  simple: 'Explain simply',
  why: 'Why it matters',
  terms: 'Key terms',
  whatsapp: 'WhatsApp blurb',
};

export const REACTION_EMOJIS = ['fire', 'mindblown', 'eyes', 'brain'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export const REACTION_META: Record<ReactionEmoji, { glyph: string; label: string }> = {
  fire: { glyph: '🔥', label: 'hot' },
  mindblown: { glyph: '🤯', label: 'mind-blown' },
  eyes: { glyph: '👀', label: 'watching' },
  brain: { glyph: '🧠', label: 'learned' },
};

export const isReactionEmoji = (value: unknown): value is ReactionEmoji =>
  typeof value === 'string' && (REACTION_EMOJIS as readonly string[]).includes(value);

/** Reactions on a story, by emoji (emoji nobody used are left out). */
export type ReactionCounts = Partial<Record<ReactionEmoji, number>>;

/** Known emoji with a positive count, in REACTION_EMOJIS order. */
export function reactionCounts(raw: Record<string, number> | null | undefined): ReactionCounts {
  const out: ReactionCounts = {};
  for (const emoji of REACTION_EMOJIS) {
    const n = Number(raw?.[emoji] ?? 0);
    if (n > 0) out[emoji] = n;
  }
  return out;
}

/** Who reacted how (the story page, SPEC §11.2). */
export interface Reactor {
  nickname: string | null;
  emojis: ReactionEmoji[];
  at: string;
}

export type ShareChannel = 'whatsapp' | 'copy' | 'bot';

export interface Engagement {
  hn?: { id: number; points: number; comments: number };
  bsky?: {
    likes: number;
    reposts: number;
    replies: number;
    quotes: number;
    posts: number;
    /** at:// URIs of the most-engaged posts linking here (refreshed by the engagement job). */
    uris?: string[];
  };
  gh?: { starsToday: number; stars?: number; repo?: string; language?: string | null };
  hf?: { upvotes: number; paperId?: string; comments?: number };
  lobsters?: { score: number; comments: number; id?: string };
  devto?: { reactions: number; comments: number; id?: number };
}

export interface EngagementPoint {
  t: string; // ISO time
  sources: number;
  hn?: number;
  hnc?: number;
  bsky?: number;
  gh?: number;
  hf?: number;
}

export interface HotComponents {
  ageH?: number;
  coverage?: number;
  authority?: number;
  engagement?: number;
  momentum?: number;
  /** The LLM's 1–5 importance rating, when the story is classified. */
  importance?: number | null;
  topicBoost?: number;
  penalty?: number;
  groupBoost?: number;
  raw?: number;
  sourcesJoined2h?: number;
  uniqueReactors?: number;
  /** Aggregated engagement across members, as used in the score. */
  totals?: Required<Pick<EngagementTotals, 'hnPoints' | 'hnComments'>> & Partial<EngagementTotals>;
  history?: EngagementPoint[];
}

export interface EngagementTotals {
  hnPoints: number;
  hnComments: number;
  bskyLikes: number;
  bskyReposts: number;
  bskyReplies: number;
  bskyQuotes: number;
  ghStarsToday: number;
  hfUpvotes: number;
  lobstersScore: number;
  devtoReactions: number;
}

export interface PushPrefs {
  digest: boolean;
  breaking: boolean;
  categories: string[];
}

export const DEFAULT_PUSH_PREFS: PushPrefs = { digest: true, breaking: false, categories: [] };
