import type { RankingWeights } from '../shared/admin';
import { DEFAULT_TOPIC_BOOSTS, type Category } from '../shared/categories';
import type { Engagement, EngagementTotals, HotComponents } from '../shared/domain';

/**
 * Hot score (SPEC §6.1). Pure functions: the rank job (ranking/rank.ts) loads the inputs,
 * the admin preview can re-run them with different weights.
 *
 *   raw = max(0, W_COVERAGE·coverage + W_ENGAGEMENT·engagement
 *                + W_AUTHORITY·(authority − 1) + W_MOMENTUM·momentum
 *                + W_IMPORTANCE·(importance − 3) / 2)
 *   hot = raw · topic_boost · penalty · group_boost / (age_h + 2) ^ GRAVITY
 *
 * Calibrated on live data (CLAUDE.md "Tuned thresholds", PLAN assumption 37). Every term
 * measures evidence *beyond the article itself*, the way HN's (points − 1) does, so a lone
 * article with no engagement scores 0 instead of a floor that freshness alone can turn
 * into a top-10 spot:
 *  - coverage = ln(distinct outlets) (SPEC: ln(1 + N)), i.e. corroborating outlets;
 *  - authority is centred on a neutral 1.0 source: top outlets add, weak ones subtract;
 *  - momentum counts outlets that joined in the last 2 h after the one that broke the story;
 *  - importance is the LLM's 1–5 rating of the event itself (classify), centred on 3 so a
 *    major launch rises before the other outlets catch up and minor items sink; 0 unrated.
 * The SPEC's GRAVITY 1.4 on these log-scaled signals made "newest" beat "covered by 7
 * outlets"; 0.8 keeps a big story in the top 10 for most of a day.
 */

export type { RankingWeights };

/** Tuned defaults (SPEC defaults: 1.0 / 0.8 / 0.4 / 0.5 / 1.4); editable in admin. */
export const DEFAULT_RANKING_WEIGHTS: Readonly<RankingWeights> = {
  coverage: 1.2,
  engagement: 0.4,
  authority: 0.4,
  momentum: 0.5,
  importance: 0.6,
  gravity: 0.8,
};

/** An old article resurfacing today counts as at most this many hours old at first sight. */
export const RESURFACE_GRACE_HOURS = 6;
/** "sources joined in the last 2 h" (momentum, the "Rising fast" chip). */
export const MOMENTUM_WINDOW_HOURS = 2;
export const PROMO_PENALTY = 0.5;
export const GROUP_BOOST_PER_REACTOR = 0.05;
export const GROUP_BOOST_MAX = 0.25;
/** Authority = mean weight of the top N outlets. */
const AUTHORITY_TOP = 3;
/** A neutral source's weight: authority above it adds to the score, below it subtracts. */
export const NEUTRAL_AUTHORITY = 1;

/** Corroboration: 0 for a lone outlet, ln 2 for two, ln 7 for seven… */
export const coverageOf = (outlets: number): number => Math.log(Math.max(1, outlets));
/** ln(1 + outlets that joined in the last 2 h, not counting the one that broke the story). */
export const momentumOf = (joined2h: number): number => Math.log1p(Math.max(0, joined2h));
/** −1 (minor) … +1 (industry-shaping); 0 when the story has no rating yet. */
export const importanceOf = (rating: number | null | undefined): number =>
  rating == null ? 0 : (Math.min(5, Math.max(1, rating)) - 3) / 2;

const HOUR_MS = 3_600_000;

export const EMPTY_TOTALS: Readonly<EngagementTotals> = {
  hnPoints: 0,
  hnComments: 0,
  bskyLikes: 0,
  bskyReposts: 0,
  bskyReplies: 0,
  bskyQuotes: 0,
  ghStarsToday: 0,
  hfUpvotes: 0,
  lobstersScore: 0,
  devtoReactions: 0,
};

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Sums member engagement (each article carries its own HN thread, Bluesky posts, …). */
export function sumEngagement(items: Iterable<Engagement | null | undefined>): EngagementTotals {
  const t: EngagementTotals = { ...EMPTY_TOTALS };
  for (const e of items) {
    if (!e) continue;
    t.hnPoints += n(e.hn?.points);
    t.hnComments += n(e.hn?.comments);
    t.bskyLikes += n(e.bsky?.likes);
    t.bskyReposts += n(e.bsky?.reposts);
    t.bskyReplies += n(e.bsky?.replies);
    t.bskyQuotes += n(e.bsky?.quotes);
    t.ghStarsToday += n(e.gh?.starsToday);
    t.hfUpvotes += n(e.hf?.upvotes);
    t.lobstersScore += n(e.lobsters?.score);
    t.devtoReactions += n(e.devto?.reactions);
  }
  return t;
}

/** The three engagement terms, before W_ENGAGEMENT (also used to order why-hot chips). */
export function engagementParts(t: EngagementTotals): { hn: number; bsky: number; repos: number } {
  return {
    hn: 0.5 * Math.log1p(t.hnPoints + 2 * t.hnComments),
    bsky: 0.3 * Math.log1p(t.bskyLikes + 3 * t.bskyReposts + 2 * t.bskyReplies + 2 * t.bskyQuotes),
    repos: 0.2 * Math.log1p(t.ghStarsToday + 5 * t.hfUpvotes + t.lobstersScore),
  };
}

export function engagementScore(t: EngagementTotals): number {
  const p = engagementParts(t);
  return p.hn + p.bsky + p.repos;
}

/**
 * age_h = hours since max(earliest member published_at, first_seen_at − 6 h). Undated
 * clusters count from first sight; the result is never negative.
 */
export function ageHours(
  c: { earliestPublishedAt: Date | null; firstSeenAt: Date },
  now: Date,
): number {
  const seen = c.firstSeenAt.getTime();
  const anchor = Math.max(
    c.earliestPublishedAt?.getTime() ?? seen,
    seen - RESURFACE_GRACE_HOURS * HOUR_MS,
  );
  return Math.max(0, (now.getTime() - anchor) / HOUR_MS);
}

/** Mean of the top-3 outlet weights (one weight per outlet: its best source). */
export function authorityOf(outletWeights: readonly number[]): number {
  const top = outletWeights
    .filter((w) => Number.isFinite(w))
    .sort((a, b) => b - a)
    .slice(0, AUTHORITY_TOP);
  if (top.length === 0) return NEUTRAL_AUTHORITY;
  return top.reduce((sum, w) => sum + w, 0) / top.length;
}

export function groupBoostOf(uniqueReactors: number): number {
  return 1 + Math.min(GROUP_BOOST_MAX, GROUP_BOOST_PER_REACTOR * Math.max(0, uniqueReactors));
}

export interface HotInput {
  category: Category;
  earliestPublishedAt: Date | null;
  firstSeenAt: Date;
  /** Distinct outlets (clusters.source_count). */
  sourceCount: number;
  /** One weight per outlet. */
  outletWeights: readonly number[];
  totals: EngagementTotals;
  /** Outlets that joined in the last 2 h, not counting the one that broke the story. */
  sourcesJoined2h: number;
  isPromotional: boolean;
  lowSignal: boolean;
  /** The LLM's 1–5 rating; null when not classified (yet). */
  importance?: number | null;
  /** Distinct devices that reacted (SPEC §11.2). */
  uniqueReactors: number;
}

export interface HotResult {
  score: number;
  components: HotComponents;
}

const round = (v: number, digits = 4) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function computeHot(
  input: HotInput,
  now: Date,
  weights: Readonly<RankingWeights> = DEFAULT_RANKING_WEIGHTS,
  topicBoosts: Readonly<Partial<Record<Category, number>>> = DEFAULT_TOPIC_BOOSTS,
): HotResult {
  const ageH = ageHours(input, now);
  const coverage = coverageOf(input.sourceCount);
  const authority = authorityOf(input.outletWeights);
  const engagement = engagementScore(input.totals);
  const momentum = momentumOf(input.sourcesJoined2h);
  const importance = importanceOf(input.importance);
  const topicBoost = topicBoosts[input.category] ?? 1;
  const penalty = input.isPromotional || input.lowSignal ? PROMO_PENALTY : 1;
  const groupBoost = groupBoostOf(input.uniqueReactors);
  const raw = Math.max(
    0,
    weights.coverage * coverage +
      weights.engagement * engagement +
      weights.authority * (authority - NEUTRAL_AUTHORITY) +
      weights.momentum * momentum +
      weights.importance * importance,
  );
  const score = (raw * topicBoost * penalty * groupBoost) / Math.pow(ageH + 2, weights.gravity);
  return {
    score,
    components: {
      ageH: round(ageH, 2),
      coverage: round(coverage),
      authority: round(authority),
      engagement: round(engagement),
      momentum: round(momentum),
      importance: input.importance ?? null,
      topicBoost,
      penalty,
      groupBoost: round(groupBoost),
      raw: round(raw),
      sourcesJoined2h: input.sourcesJoined2h,
      uniqueReactors: input.uniqueReactors,
      totals: input.totals,
    },
  };
}

/**
 * Percentile rank × 100 within the population, like SQL percent_rank(): the top score
 * → 100, the bottom → 0, ties share the lower rank. A population of one scores 100.
 * (hot_display passes only the clusters with a positive score, see ranking/rank.ts.)
 */
export function percentileRanks(scores: readonly number[]): number[] {
  const count = scores.length;
  if (count === 0) return [];
  if (count === 1) return [100];
  const sorted = [...scores].sort((a, b) => a - b);
  const below = (s: number) => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return scores.map((s) => Math.round((100 * below(s)) / (count - 1)));
}
