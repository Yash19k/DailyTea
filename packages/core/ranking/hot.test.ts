import { describe, expect, it } from 'vitest';
import {
  ageHours,
  authorityOf,
  computeHot,
  DEFAULT_RANKING_WEIGHTS,
  EMPTY_TOTALS,
  engagementScore,
  groupBoostOf,
  percentileRanks,
  sumEngagement,
  type HotInput,
} from './hot';

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function input(o: Partial<HotInput> = {}): HotInput {
  return {
    category: 'Big Tech',
    earliestPublishedAt: hoursAgo(3),
    firstSeenAt: hoursAgo(3),
    sourceCount: 2,
    outletWeights: [1, 1],
    totals: { ...EMPTY_TOTALS },
    sourcesJoined2h: 0,
    isPromotional: false,
    lowSignal: false,
    uniqueReactors: 0,
    ...o,
  };
}
const hot = (o: Partial<HotInput> = {}) => computeHot(input(o), NOW).score;

const increasing = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]!);
const decreasing = (xs: number[]) => xs.every((x, i) => i === 0 || x < xs[i - 1]!);

describe('computeHot', () => {
  it('rises with every extra source', () => {
    const scores = [1, 2, 3, 5, 8, 13].map((n) =>
      hot({ sourceCount: n, outletWeights: Array<number>(n).fill(1) }),
    );
    expect(increasing(scores)).toBe(true);
  });

  it('decays with age', () => {
    const scores = [0, 1, 3, 6, 12, 24, 48].map((h) =>
      hot({ earliestPublishedAt: hoursAgo(h), firstSeenAt: hoursAgo(h) }),
    );
    expect(decreasing(scores)).toBe(true);
  });

  it('rises with engagement and momentum', () => {
    expect(
      increasing([0, 10, 100, 1000].map((p) => hot({ totals: { ...EMPTY_TOTALS, hnPoints: p } }))),
    ).toBe(true);
    expect(increasing([0, 1, 3, 6].map((n) => hot({ sourcesJoined2h: n })))).toBe(true);
  });

  it('follows the tuned formula (SPEC §6.1 shape, see hot.ts)', () => {
    const r = computeHot(
      input({
        category: 'AI & LLMs',
        sourceCount: 4,
        outletWeights: [1.5, 1.2, 1.0, 0.6],
        totals: { ...EMPTY_TOTALS, hnPoints: 100, hnComments: 50 },
        sourcesJoined2h: 2,
      }),
      NOW,
    );
    const raw =
      1.2 * Math.log(4) + // coverage: corroborating outlets
      0.4 * 0.5 * Math.log(1 + 100 + 2 * 50) + // engagement
      0.4 * ((1.5 + 1.2 + 1.0) / 3 - 1) + // authority: top 3, centred on a neutral source
      0.5 * Math.log(3); // momentum
    expect(r.score).toBeCloseTo((raw * 1.3) / Math.pow(3 + 2, 0.8), 10);
    expect(r.components).toMatchObject({
      ageH: 3,
      topicBoost: 1.3,
      penalty: 1,
      groupBoost: 1,
      sourcesJoined2h: 2,
    });
    expect(r.components.raw).toBeCloseTo(raw, 3);
    expect(r.components.authority).toBeCloseTo((1.5 + 1.2 + 1.0) / 3, 4);
  });

  it('scores a lone article with no signals as 0, however fresh', () => {
    expect(
      hot({ sourceCount: 1, outletWeights: [1], earliestPublishedAt: NOW, firstSeenAt: NOW }),
    ).toBe(0);
    // Below-neutral outlets don't go negative…
    expect(hot({ sourceCount: 1, outletWeights: [0.6] })).toBe(0);
    // …a trusted outlet earns a small bonus, and any engagement counts.
    expect(hot({ sourceCount: 1, outletWeights: [1.5] })).toBeGreaterThan(0);
    expect(
      hot({ sourceCount: 1, outletWeights: [1], totals: { ...EMPTY_TOTALS, hnPoints: 50 } }),
    ).toBeGreaterThan(0);
  });

  it('keeps a big story above fresh single-source posts for most of a day', () => {
    const fresh = hot({
      sourceCount: 1,
      outletWeights: [1.5],
      earliestPublishedAt: hoursAgo(0.2),
      firstSeenAt: hoursAgo(0.2),
    });
    const big = (h: number) =>
      hot({
        sourceCount: 7,
        outletWeights: [1.2, 1.1, 1.0],
        earliestPublishedAt: hoursAgo(h),
        firstSeenAt: hoursAgo(h),
      });
    expect(big(12)).toBeGreaterThan(fresh);
    expect(big(20)).toBeGreaterThan(fresh);
  });

  it('halves promotional and low-signal stories', () => {
    const base = hot();
    expect(hot({ isPromotional: true })).toBeCloseTo(base / 2, 10);
    expect(hot({ lowSignal: true })).toBeCloseTo(base / 2, 10);
    expect(hot({ isPromotional: true, lowSignal: true })).toBeCloseTo(base / 2, 10);
  });

  it('applies topic boosts, including admin overrides', () => {
    const base = hot({ category: 'Security' });
    expect(hot({ category: 'AI & LLMs' })).toBeCloseTo(base * 1.3, 10);
    expect(hot({ category: 'Cloud & AWS' })).toBeCloseTo(base * 1.15, 10);
    expect(
      computeHot(input({ category: 'Security' }), NOW, DEFAULT_RANKING_WEIGHTS, {
        Security: 2,
      }).score,
    ).toBeCloseTo(base * 2, 10);
  });

  it('boosts stories the group reacted to, up to +25%', () => {
    const base = hot();
    expect(hot({ uniqueReactors: 2 })).toBeCloseTo(base * 1.1, 10);
    expect(hot({ uniqueReactors: 50 })).toBeCloseTo(base * 1.25, 10);
    expect(groupBoostOf(0)).toBe(1);
    expect(groupBoostOf(5)).toBe(1.25);
  });

  it('uses the given weights', () => {
    const noCoverage = { ...DEFAULT_RANKING_WEIGHTS, coverage: 0 };
    const a = computeHot(input({ sourceCount: 1 }), NOW, noCoverage).score;
    const b = computeHot(input({ sourceCount: 9 }), NOW, noCoverage).score;
    expect(a).toBeCloseTo(b, 10);
    const steeper = { ...DEFAULT_RANKING_WEIGHTS, gravity: 2 };
    const old = input({ earliestPublishedAt: hoursAgo(20), firstSeenAt: hoursAgo(20) });
    expect(computeHot(old, NOW, steeper).score).toBeLessThan(computeHot(old, NOW).score);
  });
});

describe('ageHours', () => {
  it('counts from the earliest published date', () => {
    expect(ageHours({ earliestPublishedAt: hoursAgo(5), firstSeenAt: hoursAgo(4) }, NOW)).toBe(5);
  });

  it('treats an old article first seen recently as at most 6 h older than that', () => {
    expect(
      ageHours({ earliestPublishedAt: hoursAgo(24 * 30), firstSeenAt: hoursAgo(1) }, NOW),
    ).toBeCloseTo(7, 10);
  });

  it('counts undated clusters from first sight and never goes negative', () => {
    expect(ageHours({ earliestPublishedAt: null, firstSeenAt: hoursAgo(2) }, NOW)).toBe(2);
    expect(ageHours({ earliestPublishedAt: hoursAgo(-1), firstSeenAt: NOW }, NOW)).toBe(0);
  });
});

describe('engagement', () => {
  it('sums members and ignores missing or invalid numbers', () => {
    const t = sumEngagement([
      { hn: { id: 1, points: 10, comments: 5 } },
      { hn: { id: 2, points: 3, comments: 1 }, gh: { starsToday: 40 } },
      {},
      null,
      { hf: { upvotes: -5 } },
      { lobsters: { score: Number.NaN, comments: 2 } },
    ]);
    expect(t).toMatchObject({
      hnPoints: 13,
      hnComments: 6,
      ghStarsToday: 40,
      hfUpvotes: 0,
      lobstersScore: 0,
    });
  });

  it('weights HN, Bluesky and repos/papers as the SPEC says', () => {
    expect(engagementScore({ ...EMPTY_TOTALS })).toBe(0);
    expect(
      engagementScore({
        ...EMPTY_TOTALS,
        bskyLikes: 10,
        bskyReposts: 2,
        bskyReplies: 1,
        bskyQuotes: 1,
      }),
    ).toBeCloseTo(0.3 * Math.log(1 + 10 + 6 + 2 + 2), 10);
    expect(
      engagementScore({ ...EMPTY_TOTALS, ghStarsToday: 100, hfUpvotes: 10, lobstersScore: 20 }),
    ).toBeCloseTo(0.2 * Math.log(1 + 100 + 50 + 20), 10);
  });
});

describe('authorityOf', () => {
  it('averages the three best outlet weights', () => {
    expect(authorityOf([0.5, 1.5, 1.2, 0.9])).toBeCloseTo((1.5 + 1.2 + 0.9) / 3, 10);
    expect(authorityOf([1.3])).toBe(1.3);
    expect(authorityOf([])).toBe(1);
  });
});

describe('percentileRanks', () => {
  it('maps the top score to 100 and the bottom to 0', () => {
    expect(percentileRanks([3, 1, 2])).toEqual([100, 0, 50]);
  });

  it('gives ties the lower rank', () => {
    expect(percentileRanks([5, 5, 1])).toEqual([50, 50, 0]);
  });

  it('handles empty and single populations', () => {
    expect(percentileRanks([])).toEqual([]);
    expect(percentileRanks([0.2])).toEqual([100]);
  });

  it('puts only the top few percent at ≥ 97', () => {
    const pct = percentileRanks(Array.from({ length: 200 }, (_, i) => i));
    expect(pct.filter((p) => p >= 97)).toHaveLength(7);
  });
});
