import { describe, expect, it } from 'vitest';
import type { Source } from '../db/schema';
import type { FetchedItem } from '../sources/types';
import {
  outletNameForDomain,
  prepareItems,
  summarizeIngest,
  type IngestSourceResult,
} from './ingest';

function makeSource(overrides: Partial<Source> = {}): Source {
  const now = new Date('2026-12-03T10:00:00Z');
  return {
    id: 1,
    slug: 'test-source',
    name: 'Test Source',
    type: 'rss',
    url: 'https://www.example.com/feed',
    homepage: null,
    defaultCategory: 'AI & LLMs',
    weight: 1,
    enabled: true,
    fetchEveryMinutes: 20,
    maxItemsPerRun: 30,
    etag: null,
    lastModified: null,
    lastFetchedAt: null,
    lastStatus: null,
    lastError: null,
    lastItemCount: null,
    consecutiveFailures: 0,
    disabledReason: null,
    config: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const item = (
  url: string,
  title = `Story at ${url}`,
  extra: Partial<FetchedItem> = {},
): FetchedItem => ({
  url,
  title,
  ...extra,
});

describe('prepareItems', () => {
  it('canonicalizes, dedupes within a run and labels the outlet from source config', async () => {
    const source = makeSource({ config: { outlet: 'Example News' } });
    const out = await prepareItems(source, [
      item('https://www.example.com/a?utm_source=rss'),
      item('https://example.com/a'), // same canonical URL
      item('https://example.com/b'),
      item('', 'no url'),
      item('https://example.com/c', ''),
    ]);
    expect(out.map((p) => p.canonical)).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(out.every((p) => p.outlet === 'Example News' && p.outletDomain === 'example.com')).toBe(
      true,
    );
    expect(out[0]!.url).toBe('https://www.example.com/a?utm_source=rss'); // original link kept for display
  });

  it('applies skipTitlePatterns and ignores invalid patterns', async () => {
    const source = makeSource({
      config: { skipTitlePatterns: ['now available in .* region', '([unclosed'] },
    });
    const out = await prepareItems(source, [
      item('https://example.com/1', 'Amazon EC2 X9 instances now available in Asia Pacific region'),
      item('https://example.com/2', 'Amazon Bedrock adds a new frontier model'),
    ]);
    expect(out.map((p) => p.item.title)).toEqual(['Amazon Bedrock adds a new frontier model']);
  });

  it('caps creatable items per run but always keeps engagement-only items', async () => {
    const source = makeSource({ maxItemsPerRun: 2 });
    const out = await prepareItems(source, [
      item('https://example.com/1'),
      item('https://example.com/2'),
      item('https://example.com/3'),
      item('https://example.com/4', 'buzz only', { onlyIfExists: true }),
    ]);
    expect(out.map((p) => p.canonical)).toEqual([
      'https://example.com/1',
      'https://example.com/2',
      'https://example.com/4',
    ]);
  });

  it('names outlets by link domain for aggregators, honouring per-item overrides', async () => {
    const hn = makeSource({ type: 'hn', name: 'Hacker News' });
    const out = await prepareItems(hn, [
      item('https://techcrunch.com/2026/12/03/x'),
      item('https://unknown-blog.dev/post'),
      item('https://news.google.com/rss/articles/abc', 'Via Google', {
        outlet: 'Reuters',
        outletDomain: 'reuters.com',
      }),
    ]);
    expect(out.map((p) => [p.outlet, p.outletDomain])).toEqual([
      ['TechCrunch', 'techcrunch.com'],
      ['unknown-blog.dev', 'unknown-blog.dev'],
      ['Reuters', 'reuters.com'],
    ]);
  });
});

describe('outletNameForDomain', () => {
  it('maps known domains, falling back to the parent domain', () => {
    expect(outletNameForDomain('techcrunch.com')).toBe('TechCrunch');
    expect(outletNameForDomain('feeds.arstechnica.com')).toBe('Ars Technica');
    expect(outletNameForDomain('openai.com')).toBe('OpenAI');
    expect(outletNameForDomain('nobody.example')).toBeUndefined();
    expect(outletNameForDomain(null)).toBeUndefined();
  });
});

describe('summarizeIngest', () => {
  it('produces compact counts without article ids', () => {
    const base = { sourceId: 1, name: 'x', durationMs: 5, newArticleIds: [1, 2, 3] };
    const results: IngestSourceResult[] = [
      { ...base, slug: 'a', status: 'ok', itemsFound: 10, itemsNew: 3, itemsUpdated: 1 },
      {
        ...base,
        slug: 'b',
        status: 'not_modified',
        itemsFound: 0,
        itemsNew: 0,
        itemsUpdated: 0,
        newArticleIds: [],
      },
      {
        ...base,
        slug: 'c',
        status: 'error',
        itemsFound: 0,
        itemsNew: 0,
        itemsUpdated: 0,
        newArticleIds: [],
        error: 'boom',
        disabled: true,
      },
    ];
    const stats = summarizeIngest(results);
    expect(stats).toEqual({
      sources: 3,
      ok: 1,
      notModified: 1,
      empty: 0,
      skipped: 0,
      errors: 1,
      found: 10,
      new: 3,
      updated: 1,
      failed: ['c'],
      disabled: ['c'],
    });
    expect(JSON.stringify(stats)).not.toContain('newArticleIds');
  });
});
