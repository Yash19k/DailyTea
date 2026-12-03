import { describe, expect, it } from 'vitest';
import { mergeOrder, mergeRule, type MergeSide } from './merge';

const T = { high: 0.86, low: 0.78 };
const NO_VECTORS = { forward: null, reverse: null };

const side = (id: string, title: string, o: Partial<MergeSide> = {}): MergeSide => ({
  id,
  title,
  memberTitles: [],
  entities: [],
  sourceCount: 1,
  articleCount: 1,
  firstSeenAt: new Date('2026-12-03T00:00:00Z'),
  classified: false,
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
    expect(
      mergeRule(side('b', 'OpenAI launches Dots agent in ChatGPT'), keep, NO_VECTORS, T)?.rule,
    ).toBe('lexical');
  });

  it('never merges different stories about the same company', () => {
    const keep = side('a', 'Nvidia unveils Rubin chips at its GTC keynote', { sourceCount: 5 });
    expect(
      mergeRule(side('b', 'Nvidia shares slide after export probe widens'), keep, NO_VECTORS, T),
    ).toBeNull();
  });

  it('merges on similarity ≥ HIGH both ways; the semantic band needs lexical support', () => {
    const keep = side('a', 'Startup ships a faster database engine');
    const both = (x: number) => ({ forward: x, reverse: x });
    expect(mergeRule(side('b', 'Unrelated words entirely'), keep, both(0.9), T)?.rule).toBe(
      'semantic',
    );
    expect(mergeRule(side('b', 'Unrelated words entirely'), keep, both(0.8), T)).toBeNull();
    expect(
      mergeRule(side('b', 'Startup ships faster database engine'), keep, both(0.8), T)?.rule,
    ).toBe('semantic+lexical');
  });

  it('needs the semantic match both ways too', () => {
    // Live case: separate data breaches whose clusters sat close together, while each
    // headline was only loosely similar to the other story.
    const keep = side('a', 'Proliance Surgeons, Omni Insurance data breaches each affect 1M');
    const drop = side('b', 'Osaic Wealth data breach affects 3.3 million individuals');
    expect(mergeRule(drop, keep, { forward: 0.93, reverse: 0.84 }, T)).toBeNull();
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
    expect(mergeRule(hearing, gtc, NO_VECTORS, T)).toBeNull();
  });

  it('keeps templated headlines about different companies apart once classified', () => {
    // Live case: "<Company> data breach affects N individuals" headlines share most words
    // and sit in the semantic band; only the LLM's entities tell the companies apart.
    const both = { forward: 0.82, reverse: 0.82 };
    const proliance = 'Proliance Surgeons data breach affects 1.69 million individuals';
    const osaic = 'Osaic Wealth data breach affects 3.3 million individuals';
    expect(mergeRule(side('b', osaic), side('a', proliance), both, T)).not.toBeNull();
    const keep = side('a', proliance, {
      classified: true,
      entities: ['Proliance Surgeons', 'Omni Insurance'],
    });
    const drop = side('b', osaic, { classified: true, entities: ['Osaic Wealth'] });
    expect(mergeRule(drop, keep, both, T)).toBeNull();
    expect(mergeRule(drop, keep, NO_VECTORS, T)).toBeNull();
    // The same subject on both sides still merges.
    const omni = side('c', 'Omni Insurance data breach affects 1.49 million people', {
      classified: true,
      entities: ['Omni Insurance'],
    });
    const roundup = side('a', 'Proliance Surgeons, Omni Insurance data breaches each affect 1M', {
      classified: true,
      entities: ['Proliance Surgeons', 'Omni Insurance'],
    });
    expect(mergeRule(omni, roundup, both, T)?.rule).toBe('semantic+lexical');
  });

  it('waits for classification before merging on wording, but not on meaning alone', () => {
    const keep = side('a', 'OpenAI rolls out Dots, its new AI agent, to ChatGPT users', {
      memberTitles: ['OpenAI launches Dots agent for ChatGPT Plus'],
      sourceCount: 4,
      classified: true,
    });
    const drop = side('b', 'OpenAI launches Dots agent in ChatGPT');
    const wait = { awaitClassification: true };
    expect(mergeRule(drop, keep, NO_VECTORS, T, wait)).toBeNull();
    expect(mergeRule({ ...drop, classified: true }, keep, NO_VECTORS, T, wait)?.rule).toBe(
      'lexical',
    );
    const close = { forward: 0.9, reverse: 0.9 };
    expect(mergeRule(drop, keep, close, T, wait)?.rule).toBe('semantic');
  });

  it("judges the dropped cluster by its own headline, not its members'", () => {
    const keep = side('a', 'Jensen Huang admits Nvidia chips reached China', { sourceCount: 5 });
    const drop = side('b', 'Nvidia beats revenue estimates on data-center demand', {
      memberTitles: ['Jensen Huang admits Nvidia chips reached China'],
    });
    expect(mergeRule(drop, keep, NO_VECTORS, T)).toBeNull();
  });
});
