import type { EngagementTotals } from '../shared/domain';
import { compactNumber } from '../shared/format';
import {
  coverageOf,
  DEFAULT_RANKING_WEIGHTS,
  engagementParts,
  importanceOf,
  momentumOf,
  type RankingWeights,
} from './hot';

/**
 * "Why it's hot" chips (SPEC §6.2): at most 3, most significant first. Significance is
 * what the signal adds to the hot score (coverage, HN, Bluesky, GitHub/HF, momentum,
 * an official source's authority), so "Covered by 12 sources" beats a 40-point HN
 * thread and vice versa. "Your group likes this" always leads (it's the friends' own
 * signal) and "Just in" comes last (it's about freshness, not strength).
 */

export const MAX_CHIPS = 3;

export const CHIP_THRESHOLDS = {
  /** "Covered by N sources" when N ≥ 3. */
  coverage: 3,
  /** "Buzzing on Bluesky · N reposts". */
  bskyReposts: 10,
  /** "Rising fast · +N sources in 2h" (outlets that joined after the first). */
  risingSources: 3,
  ghStarsToday: 20,
  hfUpvotes: 10,
  /** "Just in": younger than 1 h and covered by ≥ 2 outlets. */
  justInHours: 1,
  justInSources: 2,
  /** "Your group likes this": distinct people who reacted. */
  groupReactors: 2,
  /** "Major story": the LLM rated it 5 (industry-shaping). */
  majorStory: 5,
} as const;

export interface WhyHotInput {
  sourceCount: number;
  totals: EngagementTotals;
  sourcesJoined2h: number;
  /** Organization of the highest-weight official member source, if any. */
  officialOrg: string | null;
  officialWeight?: number;
  ageH: number;
  uniqueReactors: number;
  /** The LLM's 1–5 rating, if classified. */
  importance?: number | null;
}

const plural = (count: number, one: string, many: string) =>
  `${compactNumber(count)} ${count === 1 ? one : many}`;

export function whyHot(
  input: WhyHotInput,
  weights: Readonly<RankingWeights> = DEFAULT_RANKING_WEIGHTS,
): string[] {
  const t = input.totals;
  const parts = engagementParts(t);
  const chips: Array<{ text: string; significance: number }> = [];
  const add = (text: string, significance: number) => chips.push({ text, significance });

  if (input.uniqueReactors >= CHIP_THRESHOLDS.groupReactors) {
    add('Your group likes this', Number.POSITIVE_INFINITY);
  }
  if (input.sourceCount >= CHIP_THRESHOLDS.coverage) {
    add(
      `Covered by ${input.sourceCount} sources`,
      weights.coverage * coverageOf(input.sourceCount),
    );
  }
  if (t.hnPoints > 0) {
    add(
      `🔥 ${plural(t.hnPoints, 'pt', 'pts')} · ${plural(t.hnComments, 'comment', 'comments')} on HN`,
      weights.engagement * parts.hn,
    );
  }
  if (t.bskyReposts >= CHIP_THRESHOLDS.bskyReposts) {
    add(
      `Buzzing on Bluesky · ${plural(t.bskyReposts, 'repost', 'reposts')}`,
      weights.engagement * parts.bsky,
    );
  }
  if (input.sourcesJoined2h >= CHIP_THRESHOLDS.risingSources) {
    add(
      `Rising fast · +${input.sourcesJoined2h} sources in 2h`,
      weights.momentum * momentumOf(input.sourcesJoined2h),
    );
  }
  if ((input.importance ?? 0) >= CHIP_THRESHOLDS.majorStory) {
    add('Major story', weights.importance * importanceOf(input.importance));
  }
  if (input.officialOrg) {
    add(`Official · from ${input.officialOrg}`, weights.authority * (input.officialWeight ?? 1));
  }
  if (t.ghStarsToday >= CHIP_THRESHOLDS.ghStarsToday) {
    add(
      `${compactNumber(t.ghStarsToday)}★ today on GitHub`,
      weights.engagement * 0.2 * Math.log1p(t.ghStarsToday),
    );
  }
  if (t.hfUpvotes >= CHIP_THRESHOLDS.hfUpvotes) {
    add(
      `${plural(t.hfUpvotes, 'upvote', 'upvotes')} on HF Papers`,
      weights.engagement * 0.2 * Math.log1p(5 * t.hfUpvotes),
    );
  }
  if (
    input.ageH < CHIP_THRESHOLDS.justInHours &&
    input.sourceCount >= CHIP_THRESHOLDS.justInSources
  ) {
    add('Just in', Number.NEGATIVE_INFINITY);
  }

  // Array.prototype.sort is stable: equal significance keeps the order above. Compare
  // instead of subtracting so the ±Infinity anchors can't produce NaN.
  return chips
    .sort((a, b) =>
      a.significance === b.significance ? 0 : b.significance > a.significance ? 1 : -1,
    )
    .slice(0, MAX_CHIPS)
    .map((c) => c.text);
}
