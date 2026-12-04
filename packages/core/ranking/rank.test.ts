import { describe, expect, it } from 'vitest';
import { scoreClusters, type RankClusterRow, type RankMemberRow } from './rank';

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const row = (id: string, o: Partial<RankClusterRow> = {}): RankClusterRow => ({
  id,
  title: id,
  category: 'Big Tech',
  isPromotional: false,
  lowSignal: false,
  importance: null,
  isTechRelevant: true,
  firstSeenAt: hoursAgo(3),
  earliestPublishedAt: hoursAgo(3),
  sourceCount: 1,
  breakingAlertedAt: null,
  ...o,
});
const member = (
  clusterId: string,
  outlet: string,
  o: Partial<RankMemberRow> = {},
): RankMemberRow => ({
  clusterId,
  outlet,
  weight: 1,
  official: false,
  org: null,
  engagement: {},
  joinedAt: hoursAgo(3),
  ...o,
});

describe('scoreClusters', () => {
  it('ranks a story the AI rated important above an otherwise equal minor one', () => {
    const scored = scoreClusters(
      [
        row('minor', { sourceCount: 2, importance: 1 }),
        row('major', { sourceCount: 2, importance: 5 }),
        row('unrated', { sourceCount: 2 }),
      ],
      ['minor', 'major', 'unrated'].flatMap((id) => [
        member(id, 'techcrunch.com'),
        member(id, 'theverge.com'),
      ]),
      new Map(),
      NOW,
    );
    const score = (id: string) => scored.find((c) => c.id === id)!.hotScore;
    expect(score('major')).toBeGreaterThan(score('unrated'));
    expect(score('unrated')).toBeGreaterThan(score('minor'));
    expect(scored.find((c) => c.id === 'major')!.whyHot).toContain('Major story');
    expect(scored.find((c) => c.id === 'unrated')!.components.importance).toBeNull();
  });

  it('lifts a lone major launch above zero before other outlets join', () => {
    const [lone] = scoreClusters(
      [row('a', { importance: 5 })],
      [member('a', 'openai.com')],
      new Map(),
      NOW,
    );
    expect(lone!.hotScore).toBeGreaterThan(0);
  });

  it('counts each outlet once: its best weight, its first appearance', () => {
    const [c] = scoreClusters(
      [row('a', { sourceCount: 2 })],
      [
        member('a', 'techcrunch.com', { weight: 1.0, joinedAt: hoursAgo(1) }),
        member('a', 'techcrunch.com', { weight: 1.3, joinedAt: hoursAgo(5) }),
        member('a', 'theverge.com', { weight: 1.1, joinedAt: hoursAgo(1) }),
      ],
      new Map(),
      NOW,
    );
    expect(c!.components.authority).toBeCloseTo((1.3 + 1.1) / 2, 4);
    expect(c!.components.sourcesJoined2h).toBe(1);
  });

  it('does not count the outlet that broke the story as momentum', () => {
    const [c] = scoreClusters(
      [row('a', { sourceCount: 4, firstSeenAt: hoursAgo(1), earliestPublishedAt: hoursAgo(1) })],
      [
        member('a', 'first.com', { joinedAt: hoursAgo(1) }),
        member('a', 'second.com', { joinedAt: hoursAgo(0.8) }),
        member('a', 'third.com', { joinedAt: hoursAgo(0.5) }),
        member('a', 'fourth.com', { joinedAt: hoursAgo(0.2) }),
      ],
      new Map(),
      NOW,
    );
    expect(c!.components.sourcesJoined2h).toBe(3);
    expect(c!.whyHot).toContain('Rising fast · +3 sources in 2h');
    const [lone] = scoreClusters(
      [row('b', { firstSeenAt: hoursAgo(0.1), earliestPublishedAt: hoursAgo(0.1) })],
      [member('b', 'only.com', { joinedAt: hoursAgo(0.1) })],
      new Map(),
      NOW,
    );
    expect(lone!.components.sourcesJoined2h).toBe(0);
    expect(lone!.hotScore).toBe(0);
  });

  it('sums member engagement and names the strongest official source', () => {
    const [c] = scoreClusters(
      [row('a', { sourceCount: 3 })],
      [
        member('a', 'openai.com', { weight: 1.5, official: true, org: 'OpenAI' }),
        member('a', 'blogs.microsoft.com', { weight: 1.1, official: true, org: 'Microsoft' }),
        member('a', 'example.com', {
          engagement: { hn: { id: 1, points: 300, comments: 120 } },
        }),
      ],
      new Map(),
      NOW,
    );
    expect(c!.components.totals).toMatchObject({ hnPoints: 300, hnComments: 120 });
    expect(c!.whyHot).toEqual([
      'Covered by 3 sources',
      '🔥 300 pts · 120 comments on HN',
      'Official · from OpenAI',
    ]);
  });

  it('ranks hottest first; percentiles only among visible clusters of the last 48 h', () => {
    const ranked = scoreClusters(
      [
        row('small', { sourceCount: 1 }),
        row('big', { sourceCount: 4 }),
        row('hidden', { sourceCount: 6, isTechRelevant: false }),
        row('old', {
          sourceCount: 9,
          firstSeenAt: hoursAgo(60),
          earliestPublishedAt: hoursAgo(60),
        }),
      ],
      [],
      new Map(),
      NOW,
    );
    // A lone article with no signals scores 0, below even a 60 h old big story.
    expect(ranked.map((c) => c.id)).toEqual(['hidden', 'big', 'old', 'small']);
    expect(ranked.find((c) => c.id === 'small')!.hotScore).toBe(0);
    const byId = Object.fromEntries(ranked.map((c) => [c.id, c]));
    expect(byId.big).toMatchObject({ displayed: true, hotDisplay: 100 });
    expect(byId.small).toMatchObject({ displayed: true, hotDisplay: 0 });
    expect(byId.hidden).toMatchObject({ displayed: false, hotDisplay: 0 });
    expect(byId.old).toMatchObject({ displayed: false, hotDisplay: 0 });
  });

  it('applies the group boost and chip from distinct reactors', () => {
    const [plain] = scoreClusters([row('a', { sourceCount: 2 })], [], new Map(), NOW);
    const [liked] = scoreClusters([row('a', { sourceCount: 2 })], [], new Map([['a', 3]]), NOW);
    expect(liked!.hotScore).toBeCloseTo(plain!.hotScore * 1.15, 10);
    expect(plain!.hotScore).toBeGreaterThan(0);
    expect(liked!.whyHot).toEqual(['Your group likes this']);
  });
});
