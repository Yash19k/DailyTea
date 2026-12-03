import { describe, expect, it } from 'vitest';
import { feedFiltersKey, feedFiltersToQuery, parseFeedFilters } from './feed';

describe('parseFeedFilters', () => {
  it('defaults to the hottest stories of the last 24 h', () => {
    expect(parseFeedFilters(new URLSearchParams())).toEqual({ window: '24h', sort: 'hot' });
  });

  it('reads valid values and ignores invalid ones', () => {
    expect(
      parseFeedFilters({ category: 'security', window: '6h', sort: 'new', entity: ' Nvidia ' }),
    ).toEqual({ category: 'security', window: '6h', sort: 'new', entity: 'Nvidia' });
    expect(parseFeedFilters({ category: 'sports', window: '1y', sort: 'top' })).toEqual({
      window: '24h',
      sort: 'hot',
    });
  });

  it('searches the last 7 days unless a window is chosen', () => {
    expect(parseFeedFilters({ q: 'gemini' })).toMatchObject({ q: 'gemini', window: '7d' });
    expect(parseFeedFilters({ q: 'gemini', window: '6h' })).toMatchObject({ window: '6h' });
    expect(parseFeedFilters({ q: 'x'.repeat(300) }).q).toHaveLength(100);
  });
});

describe('feedFiltersToQuery', () => {
  it('leaves out defaults and round-trips', () => {
    expect(feedFiltersToQuery({ window: '24h', sort: 'hot' })).toBe('');
    expect(feedFiltersToQuery({ q: 'gemini', window: '7d', sort: 'hot' })).toBe('?q=gemini');
    const f = { category: 'ai', window: '6h', sort: 'covered', q: 'open source' } as const;
    const qs = feedFiltersToQuery(f);
    expect(qs).toBe('?category=ai&q=open+source&window=6h&sort=covered');
    expect(parseFeedFilters(new URLSearchParams(qs))).toEqual(f);
    expect(feedFiltersKey(f)).toBe('ai|6h|covered|open source|');
  });
});
