import { describe, expect, it } from 'vitest';
import { DEFAULT_RANKING_WEIGHTS, EMPTY_TOTALS } from './hot';
import { whyHot, type WhyHotInput } from './why-hot';

const base: WhyHotInput = {
  sourceCount: 1,
  totals: { ...EMPTY_TOTALS },
  sourcesJoined2h: 0,
  officialOrg: null,
  ageH: 5,
  uniqueReactors: 0,
};
const chips = (o: Partial<WhyHotInput>) => whyHot({ ...base, ...o });
const totals = (o: Partial<typeof EMPTY_TOTALS>) => ({ ...EMPTY_TOTALS, ...o });

describe('whyHot', () => {
  it('shows nothing for an ordinary single-source story', () => {
    expect(chips({})).toEqual([]);
  });

  it('renders coverage from 3 sources', () => {
    expect(chips({ sourceCount: 8 })).toEqual(['Covered by 8 sources']);
    expect(chips({ sourceCount: 2 })).toEqual([]);
  });

  it('renders HN points and comments whenever HN is present', () => {
    expect(chips({ totals: totals({ hnPoints: 245, hnComments: 1 }) })).toEqual([
      '🔥 245 pts · 1 comment on HN',
    ]);
    expect(chips({ totals: totals({ hnPoints: 1240, hnComments: 640 }) })).toEqual([
      '🔥 1.2k pts · 640 comments on HN',
    ]);
    expect(chips({ totals: totals({ hnPoints: 1 }) })).toEqual(['🔥 1 pt · 0 comments on HN']);
  });

  it('renders Bluesky buzz above 10 reposts', () => {
    expect(chips({ totals: totals({ bskyReposts: 12, bskyLikes: 80 }) })).toEqual([
      'Buzzing on Bluesky · 12 reposts',
    ]);
    expect(chips({ totals: totals({ bskyReposts: 9, bskyLikes: 500 }) })).toEqual([]);
  });

  it('renders momentum from 3 new sources in 2 h', () => {
    expect(chips({ sourcesJoined2h: 3 })).toEqual(['Rising fast · +3 sources in 2h']);
    expect(chips({ sourcesJoined2h: 2 })).toEqual([]);
  });

  it('renders official sources, GitHub stars and HF upvotes', () => {
    expect(chips({ officialOrg: 'OpenAI', officialWeight: 1.5 })).toEqual([
      'Official · from OpenAI',
    ]);
    expect(chips({ totals: totals({ ghStarsToday: 1840 }) })).toEqual(['1.8k★ today on GitHub']);
    expect(chips({ totals: totals({ ghStarsToday: 19 }) })).toEqual([]);
    expect(chips({ totals: totals({ hfUpvotes: 42 }) })).toEqual(['42 upvotes on HF Papers']);
    expect(chips({ totals: totals({ hfUpvotes: 9 }) })).toEqual([]);
  });

  it('renders "Just in" under 1 h with 2+ sources', () => {
    expect(chips({ sourceCount: 2, ageH: 0.5 })).toEqual(['Just in']);
    expect(chips({ sourceCount: 1, ageH: 0.5 })).toEqual([]);
    expect(chips({ sourceCount: 2, ageH: 1 })).toEqual([]);
  });

  it('renders group reactions from 2 people', () => {
    expect(chips({ uniqueReactors: 2 })).toEqual(['Your group likes this']);
    expect(chips({ uniqueReactors: 1 })).toEqual([]);
  });

  it('keeps the 3 most significant: group first, then by contribution', () => {
    expect(
      chips({
        sourceCount: 12,
        totals: totals({ hnPoints: 40, hnComments: 2 }),
        sourcesJoined2h: 5,
        officialOrg: 'Anthropic',
        officialWeight: 1.5,
        ageH: 0.5,
        uniqueReactors: 3,
      }),
    ).toEqual(['Your group likes this', 'Covered by 12 sources', 'Rising fast · +5 sources in 2h']);
  });

  it('lets a big HN thread outrank modest coverage, and vice versa', () => {
    expect(chips({ sourceCount: 3, totals: totals({ hnPoints: 800, hnComments: 400 }) })).toEqual([
      '🔥 800 pts · 400 comments on HN',
      'Covered by 3 sources',
    ]);
    expect(chips({ sourceCount: 14, totals: totals({ hnPoints: 45, hnComments: 3 }) })).toEqual([
      'Covered by 14 sources',
      '🔥 45 pts · 3 comments on HN',
    ]);
  });

  it('puts "Just in" last', () => {
    expect(chips({ sourceCount: 3, ageH: 0.2, sourcesJoined2h: 3 })).toEqual([
      'Covered by 3 sources',
      'Rising fast · +3 sources in 2h',
      'Just in',
    ]);
  });

  it('orders by the configured weights', () => {
    const input = { ...base, sourceCount: 3, totals: totals({ hnPoints: 800, hnComments: 400 }) };
    expect(whyHot(input, { ...DEFAULT_RANKING_WEIGHTS, engagement: 0.1 })).toEqual([
      'Covered by 3 sources',
      '🔥 800 pts · 400 comments on HN',
    ]);
  });
});
