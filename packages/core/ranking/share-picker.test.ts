import { describe, expect, it } from 'vitest';
import type { Category } from '../shared/categories';
import { pickShares, shareScore, type ShareCandidate } from './share-picker';

const c = (
  id: string,
  score: number,
  category: Category = 'AI & LLMs',
  extra: Partial<ShareCandidate> = {},
): ShareCandidate => ({
  id,
  category,
  hotDisplay: Math.round(score * 100),
  score,
  skipReason: null,
  sharedCosine: null,
  sharedJaccard: null,
  ...extra,
});

const ids = (r: { picks: ShareCandidate[] }) => r.picks.map((p) => p.id);

describe('shareScore', () => {
  it('blends the hot percentile and the rubric 55/45', () => {
    expect(shareScore(80, { novelty: 10, impact: 10, talkability: 10, relevance: 10 })).toBeCloseTo(
      0.55 * 0.8 + 0.45,
    );
    expect(shareScore(100, { novelty: 0, impact: 0, talkability: 0, relevance: 0 })).toBeCloseTo(
      0.55,
    );
  });

  it('uses the hot percentile alone without a rubric', () => {
    expect(shareScore(64, null)).toBeCloseTo(0.64);
  });
});

describe('pickShares', () => {
  it('takes the best five, at most two per category', () => {
    const r = pickShares(
      [
        c('ai1', 0.95),
        c('ai2', 0.94),
        c('ai3', 0.93),
        c('sec1', 0.9, 'Security'),
        c('cloud1', 0.85, 'Cloud & AWS'),
        c('big1', 0.8, 'Big Tech'),
      ],
      [],
    );
    expect(ids(r)).toEqual(['ai1', 'ai2', 'sec1', 'cloud1', 'big1']);
  });

  it('drops what the LLM says to skip and what repeats a recent share', () => {
    const r = pickShares(
      [
        c('ad', 0.99, 'AI & LLMs', { skipReason: 'sponsored' }),
        c('dup', 0.98, 'Security', { sharedCosine: 0.83 }),
        c('dup-lexical', 0.97, 'Big Tech', { sharedJaccard: 0.6 }),
        c('near', 0.96, 'Cloud & AWS', { sharedCosine: 0.79 }),
        c('ok', 0.5, 'Research'),
      ],
      [],
    );
    expect(ids(r)).toEqual(['near', 'ok']);
    expect(r.excluded).toEqual([
      { id: 'ad', reason: 'llm_skip' },
      { id: 'dup', reason: 'similar_to_shared' },
      { id: 'dup-lexical', reason: 'similar_to_shared' },
    ]);
  });

  it('keeps the previous picks unless a newcomer beats one by 10 %', () => {
    const previous = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const base = [
      c('p1', 0.9, 'AI & LLMs'),
      c('p2', 0.85, 'Security'),
      c('p3', 0.8, 'Cloud & AWS'),
      c('p4', 0.75, 'Big Tech'),
      c('p5', 0.7, 'Research'),
    ];
    // 0.80 beats p4 (0.75) by < 10 %: no churn. (p5 is the only learnable pick: protected.)
    expect(ids(pickShares([...base, c('new', 0.8, 'India Tech')], previous))).toEqual(previous);
    // 0.83 beats p4 by > 10 %: it takes p4's place.
    expect(ids(pickShares([...base, c('new', 0.83, 'India Tech')], previous))).toEqual([
      'p1',
      'p2',
      'new',
      'p3',
      'p5',
    ]);
    // Without the learnable rule in play, the weakest pick goes first.
    const noLearnable = base.map((p) =>
      p.id === 'p5' ? { ...p, category: 'Policy & Regulation' as const } : p,
    );
    expect(ids(pickShares([...noLearnable, c('new', 0.78, 'India Tech')], previous))).toEqual([
      'p1',
      'p2',
      'p3',
      'new',
      'p4',
    ]);
  });

  it('fills slots left by previous picks that dropped out', () => {
    const r = pickShares(
      [c('p1', 0.6), c('n1', 0.9, 'Security'), c('n2', 0.7, 'Big Tech')],
      ['p1', 'gone'],
    );
    expect(ids(r)).toEqual(['n1', 'n2', 'p1']);
  });

  it('includes a learnable story when one scores at least 0.5', () => {
    const many = [
      c('a1', 0.95),
      c('a2', 0.94),
      c('s1', 0.93, 'Security'),
      c('s2', 0.92, 'Security'),
      c('b1', 0.91, 'Big Tech'),
    ];
    expect(ids(pickShares([...many, c('paper', 0.55, 'Research')], []))).toContain('paper');
    expect(ids(pickShares([...many, c('paper', 0.45, 'Research')], []))).not.toContain('paper');
    expect(ids(pickShares([...many, c('tool', 0.6, 'Dev Tools & Open Source')], []))).toEqual([
      'a1',
      'a2',
      's1',
      's2',
      'tool',
    ]);
  });

  it('never drops stories already shared from today’s list', () => {
    const r = pickShares(
      [
        c('shared', 0.4, 'AI & LLMs', { pinned: true, sharedCosine: 1 }),
        c('n1', 0.99, 'AI & LLMs'),
        c('n2', 0.98, 'AI & LLMs'),
        c('n3', 0.97, 'Security'),
        c('n4', 0.96, 'Big Tech'),
        c('n5', 0.95, 'Cloud & AWS'),
      ],
      ['shared'],
    );
    expect(ids(r)).toContain('shared');
    expect(r.picks).toHaveLength(5);
  });
});
