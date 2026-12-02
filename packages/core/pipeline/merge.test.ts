import { describe, expect, it } from 'vitest';
import { mergeOrder, mergeRule, type MergeSide } from './merge';

const T = { high: 0.86, low: 0.78 };

const side = (id: string, title: string, o: Partial<MergeSide> = {}): MergeSide => ({
  id,
  title,
  memberTitles: [],
  entities: [],
  sourceCount: 1,
  articleCount: 1,
  firstSeenAt: new Date('2026-12-03T00:00:00Z'),
  ...o,
});

describe('mergeOrder', () => {
  it('keeps the cluster with more outlets, then more articles, then the older one', () => {
    const big = side('a', 'x', { sourceCount: 4 });
    const small = side('b', 'x', { sourceCount: 1, articleCount: 6 });
    expect(mergeOrder(big, small).keep.id).toBe('a');
    expect(mergeOrder(small, big).keep.id).toBe('a');

    const more = side('c', 'x', { articleCount: 3 });
    expect(mergeOrder(side('d', 'x'), more).keep.id).toBe('c');

    const older = side('e', 'x', { firstSeenAt: new Date('2026-12-02T00:00:00Z') });
    expect(mergeOrder(side('f', 'x'), older)).toMatchObject({
      keep: { id: 'e' },
      drop: { id: 'f' },
    });
  });
});

describe('mergeRule', () => {
  it('folds a stray headline into the story it belongs to', () => {
    const keep = side('a', 'OpenAI rolls out Dots, its new AI agent, to ChatGPT users', {
      memberTitles: ['OpenAI launches Dots agent for ChatGPT Plus'],
      sourceCount: 4,
    });
    expect(mergeRule(side('b', 'OpenAI launches Dots agent in ChatGPT'), keep, null, T)?.rule).toBe(
      'lexical',
    );
  });

  it('never merges different stories about the same company', () => {
    const keep = side('a', 'Nvidia unveils Rubin chips at its GTC keynote', { sourceCount: 5 });
    expect(
      mergeRule(side('b', 'Nvidia shares slide after export probe widens'), keep, null, T),
    ).toBeNull();
  });

  it('merges on centroid similarity ≥ HIGH; the semantic band needs lexical support', () => {
    const keep = side('a', 'Startup ships a faster database engine');
    expect(mergeRule(side('b', 'Unrelated words entirely'), keep, 0.9, T)?.rule).toBe('semantic');
    expect(mergeRule(side('b', 'Unrelated words entirely'), keep, 0.8, T)).toBeNull();
    expect(mergeRule(side('b', 'Startup ships faster database engine'), keep, 0.8, T)?.rule).toBe(
      'semantic+lexical',
    );
  });

  it('needs the match both ways, so one borderline member cannot chain two stories', () => {
    // Live case: CNBC's GTC article mentions the Capitol Hill visit; ET's earlier story
    // about the upcoming hearing matched that one member (J 0.38 + Nvidia, Jensen Huang).
    const gtc = side('a', 'Nvidia’s Jensen Huang Arrives at GTC, Plans to Speak at Event', {
      memberTitles: [
        "Jensen Huang speaks at Nvidia's GTC conference after Capitol Hill visit",
        "'Sorry about that': Jensen Huang speaks at Nvidia conference after company scandal",
      ],
      sourceCount: 3,
    });
    const hearing = side(
      'b',
      "Nvidia's Jensen Huang to appear for questioning on Capitol Hill as probes begin",
    );
    expect(mergeRule(hearing, gtc, null, T)).toBeNull();
  });

  it("judges the dropped cluster by its own headline, not its members'", () => {
    const keep = side('a', 'Jensen Huang admits Nvidia chips reached China', { sourceCount: 5 });
    const drop = side('b', 'Nvidia beats revenue estimates on data-center demand', {
      memberTitles: ['Jensen Huang admits Nvidia chips reached China'],
    });
    expect(mergeRule(drop, keep, null, T)).toBeNull();
  });
});
