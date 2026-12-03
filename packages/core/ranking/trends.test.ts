import { describe, expect, it } from 'vitest';
import { computeTrendRows, risingScore, type EntityHourCount } from './trends';

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const at = (entity: string, h: number, count = 1): EntityHourCount => ({
  entity,
  hour: hoursAgo(h),
  count,
});

describe('risingScore', () => {
  it('measures today against the usual day, damped for busy entities', () => {
    expect(risingScore(10, 0)).toBe(10);
    expect(risingScore(10, 3)).toBeCloseTo(3.5);
    expect(risingScore(2, 2)).toBe(0);
    expect(risingScore(1, 3)).toBeLessThan(0);
  });
});

describe('computeTrendRows', () => {
  it('builds sparklines and baselines, drops quiet entities and ranks by rising score', () => {
    const counts = [
      // Gemini: 6 stories today, nothing before → new and rising.
      at('gemini 4', 1, 4),
      at('gemini 4', 5, 2),
      // OpenAI: busy every day (3/day for a week), 5 today.
      ...Array.from({ length: 7 }, (_, d) => at('openai', 30 + d * 24, 3)),
      at('openai', 2, 5),
      // A single mention today: below the minimum.
      at('rust', 3, 1),
    ];
    const firstSeen = new Map([
      ['gemini 4', hoursAgo(5)],
      ['openai', hoursAgo(40 * 24)],
      ['rust', hoursAgo(3)],
    ]);
    const rows = computeTrendRows(counts, firstSeen, NOW);
    expect(rows.map((r) => r.entity)).toEqual(['gemini 4', 'openai']);

    const [gemini, openai] = rows;
    expect(gemini).toMatchObject({ count24h: 6, baselineDaily: 0, isNew: true });
    expect(gemini?.sparkline).toEqual([0, 0, 0, 0, 0, 0, 6]);
    expect(gemini?.risingScore).toBe(6);

    // Days 1–6 land in the sparkline (day 7 only in the baseline).
    expect(openai?.sparkline).toEqual([3, 3, 3, 3, 3, 3, 5]);
    expect(openai).toMatchObject({ count24h: 5, baselineDaily: 3, isNew: false });
    expect(openai?.risingScore).toBe(1);
  });

  it('ignores counts from the future and treats unknown first-seen as new', () => {
    const rows = computeTrendRows([at('x', -2, 9), at('y', 1, 3)], new Map(), NOW);
    expect(rows).toEqual([
      expect.objectContaining({ entity: 'y', count24h: 3, isNew: true }),
    ]);
  });
});
