import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { articles, sourceRuns, sources, type NewSource, type Source } from '../db/schema';
import { FETCHERS } from '../sources/registry';
import type { FetchedItem } from '../sources/types';
import { resetDb } from '../test/db';
import { MAX_CONSECUTIVE_FAILURES, prepareItems, runIngestSource, upsertArticles } from './ingest';

const NOW = new Date('2026-12-03T06:00:00Z'); // 11:30 IST

async function addSource(
  values: Partial<NewSource> & Pick<NewSource, 'slug' | 'type'>,
): Promise<Source> {
  const [row] = await getDb()
    .insert(sources)
    .values({
      name: values.slug,
      url: `https://${values.slug}.example.com/feed`,
      defaultCategory: 'AI & LLMs',
      ...values,
    })
    .returning();
  return row!;
}

async function upsert(source: Source, items: FetchedItem[], now = NOW) {
  return upsertArticles(source, await prepareItems(source, items), now);
}

const articleByUrl = async (canonicalUrl: string) =>
  (await getDb().select().from(articles).where(eq(articles.canonicalUrl, canonicalUrl)))[0];

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());
afterAll(closeDb);

describe('upsertArticles', () => {
  it('lets a publisher take over a link first seen on an aggregator, merging engagement', async () => {
    const hn = await addSource({ slug: 'hacker-news', type: 'hn', name: 'Hacker News' });
    const tc = await addSource({
      slug: 'techcrunch',
      type: 'rss',
      name: 'TechCrunch',
      config: { outlet: 'TechCrunch' },
    });
    const url = 'https://techcrunch.com/2026/12/03/chip-deal/';

    const first = await upsert(hn, [
      {
        url,
        title: 'Chip deal (HN title)',
        engagement: { hn: { id: 1, points: 120, comments: 40 } },
      },
    ]);
    expect(first.newIds).toHaveLength(1);
    let row = (await articleByUrl('https://techcrunch.com/2026/12/03/chip-deal'))!;
    expect(row).toMatchObject({
      sourceId: hn.id,
      outlet: 'TechCrunch',
      outletDomain: 'techcrunch.com',
      contentStatus: 'pending',
    });

    const fullText = 'Full article text. '.repeat(100);
    const second = await upsert(tc, [
      {
        url,
        title: 'Chip deal announced',
        excerpt: 'Publisher excerpt',
        publishedAt: new Date('2026-12-03T05:00:00Z'),
        contentText: fullText,
      },
    ]);
    expect(second).toEqual({ newIds: [], updated: 1 });
    row = (await articleByUrl('https://techcrunch.com/2026/12/03/chip-deal'))!;
    expect(row).toMatchObject({
      sourceId: tc.id,
      title: 'Chip deal announced',
      excerpt: 'Publisher excerpt',
      contentStatus: 'ok',
      engagement: { hn: { id: 1, points: 120, comments: 40 } },
    });
    expect(row.contentHash).toMatch(/^[0-9a-f]{40}$/);

    // Later HN refresh: only engagement changes; the publisher keeps ownership.
    const third = await upsert(hn, [
      {
        url,
        title: 'Chip deal (HN title)',
        engagement: { hn: { id: 1, points: 180, comments: 66 } },
      },
    ]);
    expect(third.updated).toBe(1);
    row = (await articleByUrl('https://techcrunch.com/2026/12/03/chip-deal'))!;
    expect(row.sourceId).toBe(tc.id);
    expect(row.title).toBe('Chip deal announced');
    expect(row.engagement.hn?.points).toBe(180);

    // Unchanged engagement → no write.
    const fourth = await upsert(hn, [
      { url, title: 'x', engagement: { hn: { id: 1, points: 180, comments: 66 } } },
    ]);
    expect(fourth).toEqual({ newIds: [], updated: 0 });
  });

  it('keeps aggregator metadata when the publisher item lacks it', async () => {
    const hn = await addSource({ slug: 'hacker-news', type: 'hn' });
    const pub = await addSource({ slug: 'pub', type: 'rss' });
    const published = new Date('2026-12-02T20:00:00Z');
    await upsert(hn, [
      { url: 'https://pub.example.com/a', title: 'A', excerpt: 'from hn', publishedAt: published },
    ]);
    await upsert(pub, [{ url: 'https://pub.example.com/a', title: 'A (publisher)' }]);
    const row = (await articleByUrl('https://pub.example.com/a'))!;
    expect(row.sourceId).toBe(pub.id);
    expect(row.excerpt).toBe('from hn');
    expect(row.publishedAt?.toISOString()).toBe(published.toISOString());
  });

  it('defaults published_at to the fetch time and marks noExtract items blocked', async () => {
    const gh = await addSource({ slug: 'github-trending', type: 'github_trending' });
    await upsert(gh, [
      { url: 'https://github.com/acme/rocket', title: 'acme/rocket: fast', noExtract: true },
    ]);
    const row = (await articleByUrl('https://github.com/acme/rocket'))!;
    expect(row.publishedAt?.toISOString()).toBe(NOW.toISOString());
    expect(row.contentStatus).toBe('blocked');
  });

  it('never creates articles from engagement-only items', async () => {
    const bsky = await addSource({ slug: 'bluesky', type: 'bluesky' });
    const res = await upsert(bsky, [
      {
        url: 'https://example.com/x',
        title: 'buzz',
        onlyIfExists: true,
        engagement: { bsky: { likes: 3, reposts: 0, replies: 0, quotes: 0, posts: 1 } },
      },
    ]);
    expect(res).toEqual({ newIds: [], updated: 0 });
  });

  it('enforces maxPerDay across runs within the IST day', async () => {
    const hf = await addSource({ slug: 'hf-papers', type: 'hf_papers', config: { maxPerDay: 2 } });
    const items = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        url: `https://arxiv.org/abs/2612.0000${i}`,
        title: `Paper ${i}`,
      }));
    expect((await upsert(hf, items(3))).newIds).toHaveLength(2);
    expect((await upsert(hf, items(5))).newIds).toHaveLength(0);
    // Next IST day (00:30 IST on 4 Dec = 19:00 UTC on 3 Dec): budget resets.
    expect((await upsert(hf, items(5), new Date('2026-12-03T19:00:00Z'))).newIds).toHaveLength(2);
  });
});

describe('runIngestSource', () => {
  it('records ok runs and resets the failure streak', async () => {
    const src = await addSource({ slug: 'feed', type: 'rss', consecutiveFailures: 3 });
    vi.spyOn(FETCHERS, 'rss').mockResolvedValue({
      items: [{ url: 'https://feed.example.com/1', title: 'One' }],
      etag: '"abc"',
    });
    const res = await runIngestSource(src.id, { now: NOW });
    expect(res).toMatchObject({ status: 'ok', itemsFound: 1, itemsNew: 1 });
    const [row] = await getDb().select().from(sources).where(eq(sources.id, src.id));
    expect(row).toMatchObject({
      lastStatus: 'ok',
      consecutiveFailures: 0,
      etag: '"abc"',
      lastItemCount: 1,
    });
    const runs = await getDb().select().from(sourceRuns).where(eq(sourceRuns.sourceId, src.id));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'ok', itemsFound: 1, itemsNew: 1 });
  });

  it('auto-disables a source after repeated failures', async () => {
    const src = await addSource({
      slug: 'flaky',
      type: 'rss',
      consecutiveFailures: MAX_CONSECUTIVE_FAILURES - 2,
    });
    vi.spyOn(FETCHERS, 'rss').mockRejectedValue(new Error('HTTP 500'));

    let res = await runIngestSource(src.id, { now: NOW });
    expect(res).toMatchObject({ status: 'error', disabled: false });
    res = await runIngestSource(src.id, { now: NOW });
    expect(res).toMatchObject({ status: 'error', disabled: true });

    const [row] = await getDb().select().from(sources).where(eq(sources.id, src.id));
    expect(row!.enabled).toBe(false);
    expect(row!.consecutiveFailures).toBe(MAX_CONSECUTIVE_FAILURES);
    expect(row!.disabledReason).toContain('HTTP 500');
  });

  it('handles not-modified and skipped fetches without touching articles', async () => {
    const src = await addSource({ slug: 'cached', type: 'rss' });
    vi.spyOn(FETCHERS, 'rss').mockResolvedValueOnce({ items: [], notModified: true });
    expect((await runIngestSource(src.id, { now: NOW })).status).toBe('not_modified');
    vi.spyOn(FETCHERS, 'rss').mockResolvedValueOnce({
      items: [],
      skipped: 'robots.txt disallows this page',
    });
    expect((await runIngestSource(src.id, { now: NOW })).status).toBe('skipped');
    const [row] = await getDb().select().from(sources).where(eq(sources.id, src.id));
    expect(row).toMatchObject({
      lastStatus: 'skipped',
      lastError: 'robots.txt disallows this page',
    });
    expect(await getDb().select().from(articles)).toHaveLength(0);
  });
});
