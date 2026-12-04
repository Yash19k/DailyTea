import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import {
  articles,
  clusterMerges,
  clusters,
  jobRuns,
  shares,
  sources,
  topPicks,
  type Cluster,
  type Source,
} from '../db/schema';
import type { Category, Engagement, FeedFilters, FeedSort } from '../shared';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource, unitVector } from '../test/fixtures';
import { ValidationError } from '../util/errors';
import { feedRequest, getFeed } from './feed';
import { getFeedMeta, getSourcesHealth } from './meta';
import { getStory } from './story';
import { getTop5 } from './top5';

const NOW = new Date('2026-12-03T06:30:00Z'); // 12:00 IST
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const SECRET_TEXT = 'FULL-ARTICLE-TEXT-NEVER-SERVED';

let seq = 0;
const filters = (o: Partial<FeedFilters> = {}): FeedFilters => ({
  window: '24h',
  sort: 'hot',
  ...o,
});

interface StoryOpts {
  outlets?: Array<{ domain: string; source?: Source; publishedHoursAgo?: number }>;
  hoursOld?: number;
  category?: Category;
  hotScore?: number;
  hotDisplay?: number;
  excerpt?: string | null;
  extra?: Partial<Cluster>;
  engagement?: Engagement;
}

let wire: Source;
let blog: Source;

/** A cluster with one article per outlet; the first outlet's article is the representative. */
async function story(title: string, o: StoryOpts = {}): Promise<Cluster> {
  seq++;
  const hoursOld = o.hoursOld ?? 2;
  const outlets = o.outlets ?? [{ domain: `outlet${seq}.example.com` }];
  const c = await addCluster({
    title,
    category: o.category ?? 'AI & LLMs',
    firstSeenAt: hoursAgo(hoursOld),
    earliestPublishedAt: hoursAgo(hoursOld),
    sourceCount: outlets.length,
    hotScore: o.hotScore ?? 0,
    hotDisplay: o.hotDisplay ?? 0,
    searchText: title,
    ...o.extra,
  });
  let rep: number | undefined;
  for (const [i, outlet] of outlets.entries()) {
    const a = await addArticle(outlet.source ?? wire, {
      title: i === 0 ? title : `${title} (${outlet.domain})`,
      clusterId: c.id,
      outletDomain: outlet.domain,
      outlet: outlet.domain.split('.')[0],
      publishedAt: hoursAgo(outlet.publishedHoursAgo ?? hoursOld),
      fetchedAt: hoursAgo(outlet.publishedHoursAgo ?? hoursOld),
      excerpt:
        i === 0
          ? o.excerpt === undefined
            ? `${title}: here is what happened and why it matters.`
            : o.excerpt
          : null,
      contentText: SECRET_TEXT,
      ...(i === 0 && o.engagement ? { engagement: o.engagement } : {}),
    });
    rep ??= a.id;
  }
  await getDb().update(clusters).set({ representativeArticleId: rep }).where(eq(clusters.id, c.id));
  return c;
}

async function allPages(f: FeedFilters, limit: number): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await getFeed(f, { now: NOW, limit, ...(cursor ? { cursor } : {}) });
    pages.push(page.items.map((s) => s.title));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return pages;
}

beforeEach(async () => {
  await resetDb();
  wire = await addSource({ slug: 'wire', name: 'Wire', weight: 1.0 });
  blog = await addSource({ slug: 'lab', name: 'Lab Blog', weight: 1.5 });
});
afterAll(closeDb);

describe('getFeed', () => {
  it('lists tech-relevant stories from the window, hottest first, as cards', async () => {
    await story('Big launch', {
      hotScore: 3,
      hotDisplay: 100,
      outlets: [
        { domain: 'a.example.com' },
        { domain: 'lab.example.com', source: blog, publishedHoursAgo: 1 },
        { domain: 'c.example.com' },
        { domain: 'd.example.com' },
        { domain: 'e.example.com' },
      ],
      extra: { whyHot: ['Covered by 5 sources'] },
    });
    await story('Small update', { hotScore: 1, hotDisplay: 40 });
    await story('Off-topic', { hotScore: 9, extra: { isTechRelevant: false } });
    await story('Yesterday', { hotScore: 5, hoursOld: 30 });

    const page = await getFeed(filters(), { now: NOW });
    expect(page.items.map((s) => s.title)).toEqual(['Big launch', 'Small update']);
    expect(page.nextCursor).toBeNull();

    const big = page.items[0]!;
    expect(big).toMatchObject({
      sourceCount: 5,
      hotDisplay: 100,
      whyHot: ['Covered by 5 sources'],
      outlet: 'a',
      outletDomain: 'a.example.com',
      excerpt: 'here is what happened and why it matters.',
      category: 'AI & LLMs',
    });
    expect(big.url).toMatch(/^https:\/\/a\.example\.com\//);
    // Four favicons: the trusted outlet first, then the earliest.
    expect(big.outlets.map((o) => o.domain)).toEqual([
      'lab.example.com',
      'a.example.com',
      'c.example.com',
      'd.example.com',
    ]);
    expect(big.storyAt).toBe(hoursAgo(2).toISOString());
    expect(JSON.stringify(page)).not.toContain(SECRET_TEXT);

    // The 7-day window includes yesterday's story.
    const week = await getFeed(filters({ window: '7d' }), { now: NOW });
    expect(week.items.map((s) => s.title)).toEqual(['Yesterday', 'Big launch', 'Small update']);
  });

  it('filters by category, search and entity', async () => {
    await story('Nvidia ships a new GPU', {
      category: 'Gadgets & Hardware',
      hotScore: 2,
      extra: { entities: ['Nvidia'] },
    });
    await story('OpenAI updates ChatGPT memory', {
      hotScore: 1,
      extra: { entities: ['OpenAI'] },
    });
    const titles = async (f: Partial<FeedFilters>) =>
      (await getFeed(filters(f), { now: NOW })).items.map((s) => s.title);

    expect(await titles({ category: 'hardware' })).toEqual(['Nvidia ships a new GPU']);
    expect(await titles({ q: 'chatgpt memory' })).toEqual(['OpenAI updates ChatGPT memory']);
    expect(await titles({ q: 'shipping' })).toEqual(['Nvidia ships a new GPU']); // stemmed
    expect(await titles({ entity: 'Nvidia' })).toEqual(['Nvidia ships a new GPU']);
    // Trend names come in lower case or another spelling: the filter ignores case.
    expect(await titles({ entity: 'openai' })).toEqual(['OpenAI updates ChatGPT memory']);
    expect(await titles({ entity: 'Open' })).toEqual([]);
    expect(await titles({ q: 'quantum' })).toEqual([]);
  });

  it('sorts by newest and by coverage', async () => {
    await story('Old but hot', { hotScore: 9, hoursOld: 10 });
    await story('Fresh', { hotScore: 1, hoursOld: 1 });
    await story('Widely covered', {
      hotScore: 2,
      hoursOld: 5,
      outlets: [
        { domain: 'x.example.com' },
        { domain: 'y.example.com' },
        { domain: 'z.example.com' },
      ],
    });
    const titles = async (sort: FeedSort) =>
      (await getFeed(filters({ sort }), { now: NOW })).items.map((s) => s.title);
    expect(await titles('hot')).toEqual(['Old but hot', 'Widely covered', 'Fresh']);
    expect(await titles('new')).toEqual(['Fresh', 'Widely covered', 'Old but hot']);
    expect(await titles('covered')).toEqual(['Widely covered', 'Old but hot', 'Fresh']);
  });

  it('pages with keyset cursors without gaps or repeats (ties broken by id)', async () => {
    for (let i = 0; i < 7; i++) {
      await story(`Story ${i}`, {
        hotScore: i < 4 ? 1 : 2, // ties
        hoursOld: 1 + (i % 3), // ties for "new" too
        outlets: Array.from({ length: 1 + (i % 2) }, (_, j) => ({
          domain: `o${i}${j}.example.com`,
        })),
      });
    }
    for (const sort of ['hot', 'new', 'covered'] as const) {
      const pages = await allPages(filters({ sort }), 3);
      expect(pages.map((p) => p.length)).toEqual([3, 3, 1]);
      expect(new Set(pages.flat()).size).toBe(7);
    }
  });

  it('rejects malformed cursors and cursors from another sort', async () => {
    await story('A', { hotScore: 1 });
    await story('B', { hotScore: 2 });
    const { nextCursor } = await getFeed(filters(), { now: NOW, limit: 1 });
    expect(nextCursor).not.toBeNull();
    await expect(
      getFeed(filters({ sort: 'new' }), { now: NOW, cursor: nextCursor! }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(getFeed(filters(), { now: NOW, cursor: 'not-a-cursor' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('dates an old article that resurfaced today from when we first saw it', async () => {
    const c = await story('Resurfaced paper', { hotScore: 1, hoursOld: 1 });
    await getDb()
      .update(clusters)
      .set({ earliestPublishedAt: hoursAgo(24 * 30) })
      .where(eq(clusters.id, c.id));
    const day = await getFeed(filters(), { now: NOW });
    expect(day.items[0]?.storyAt).toBe(hoursAgo(7).toISOString());
    expect((await getFeed(filters({ window: '6h' }), { now: NOW })).items).toEqual([]);
  });
});

describe('card pictures', () => {
  /** Sets each article's image_url in outlet order. */
  async function images(c: Cluster, urls: Array<string | null>) {
    const rows = await getDb()
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.clusterId, c.id))
      .orderBy(articles.id);
    for (const [i, r] of rows.entries())
      await getDb()
        .update(articles)
        .set({ imageUrl: urls[i] ?? null })
        .where(eq(articles.id, r.id));
  }
  const imageOf = async (title: string) =>
    (await getFeed(filters(), { now: NOW })).items.find((s) => s.title === title)?.image;

  it("prefers the representative's picture and credits its outlet", async () => {
    const c = await story('Pictured', {
      hotScore: 2,
      outlets: [{ domain: 'first.example.com' }, { domain: 'second.example.com' }],
    });
    await images(c, ['https://first.example.com/a.jpg', 'https://second.example.com/b.jpg']);
    expect(await imageOf('Pictured')).toEqual({
      url: 'https://first.example.com/a.jpg',
      credit: 'first',
    });
  });

  it('borrows another outlet’s picture and skips logos, SVGs and plain http', async () => {
    const c = await story('Borrowed', {
      hotScore: 2,
      outlets: [
        { domain: 'gnews.example.com' },
        { domain: 'logo.example.com' },
        { domain: 'http.example.com' },
        { domain: 'svg.example.com' },
        { domain: 'photo.example.com' },
      ],
    });
    await images(c, [
      null,
      'https://logo.example.com/static/site-logo.png',
      'http://http.example.com/a.jpg',
      'https://svg.example.com/a.svg',
      'https://photo.example.com/news/a.jpg?w=800',
    ]);
    expect(await imageOf('Borrowed')).toEqual({
      url: 'https://photo.example.com/news/a.jpg?w=800',
      credit: 'photo',
    });
  });

  it('is null when no covering article has a usable picture', async () => {
    await story('Bare', { hotScore: 2 });
    expect(await imageOf('Bare')).toBeNull();
  });
});

describe('feedRequest', () => {
  it('validates the API query and applies defaults', () => {
    expect(feedRequest({})).toEqual({ filters: { window: '24h', sort: 'hot' }, limit: 20 });
    expect(feedRequest({ category: 'all', q: 'gemini' })).toMatchObject({
      filters: { window: '7d', sort: 'hot', q: 'gemini' },
    });
    expect(feedRequest({ category: 'security', sort: 'new', limit: '5' })).toMatchObject({
      filters: { category: 'security', sort: 'new' },
      limit: 5,
    });
    expect(() => feedRequest({ category: 'sports' })).toThrow(ValidationError);
    expect(() => feedRequest({ window: '1y' })).toThrow(ValidationError);
    expect(() => feedRequest({ limit: '500' })).toThrow(ValidationError);
  });
});

describe('getStory', () => {
  it('returns every source, discussions, history and never the article text', async () => {
    const c = await story('Lab releases a model', {
      outlets: [
        { domain: 'lab.example.com', source: blog, publishedHoursAgo: 3 },
        { domain: 'news.example.com', publishedHoursAgo: 2 },
      ],
      engagement: {
        hn: { id: 42, points: 300, comments: 120 },
        hf: { upvotes: 12, paperId: '2612.00001' },
        bsky: {
          likes: 40,
          reposts: 12,
          replies: 1,
          quotes: 0,
          posts: 1,
          uris: ['at://did:plc:abc/app.bsky.feed.post/3kxyz'],
        },
      },
      extra: {
        entities: ['OpenAI'],
        hotComponents: { history: [{ t: hoursAgo(1).toISOString(), sources: 2, hn: 250 }] },
      },
    });
    const res = await getStory(c.id, NOW);
    if (res.kind !== 'story') throw new Error(`expected a story, got ${res.kind}`);
    const s = res.story;
    expect(s.sources.map((x) => [x.outlet, x.via, x.representative])).toEqual([
      ['lab', 'Lab Blog', true],
      ['news', 'Wire', false],
    ]);
    expect(s.discussions.map((d) => [d.platform, d.url, d.stats])).toEqual([
      ['hn', 'https://news.ycombinator.com/item?id=42', '300 pts · 120 comments'],
      ['bluesky', 'https://bsky.app/profile/did:plc:abc/post/3kxyz', '12 reposts · 40 likes'],
      ['hf', 'https://huggingface.co/papers/2612.00001', '12 upvotes'],
    ]);
    expect(s.history).toHaveLength(1);
    expect(s.entities).toEqual(['OpenAI']);
    expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
  });

  it('finds related stories by centroid, above the similarity floor', async () => {
    const target = await story('Target', { extra: { centroid: unitVector({ 0: 1 }) } });
    await story('Close', { extra: { centroid: unitVector({ 0: 1, 1: 0.3 }) } });
    await story('Far', { extra: { centroid: unitVector({ 0: 0.2, 2: 1 }) } });
    await story('Off-topic twin', {
      extra: { centroid: unitVector({ 0: 1 }), isTechRelevant: false },
    });
    const res = await getStory(target.id, NOW);
    expect(res.kind === 'story' && res.story.related.map((r) => r.title)).toEqual(['Close']);
  });

  it('falls back to shared entities without embeddings', async () => {
    const target = await story('Nvidia earnings', { extra: { entities: ['Nvidia', 'TSMC'] } });
    await story('TSMC capacity', { hotScore: 1, extra: { entities: ['TSMC'] } });
    await story('Nvidia and TSMC deal', { extra: { entities: ['TSMC', 'Nvidia'] } });
    await story('Unrelated', { hotScore: 5, extra: { entities: ['OpenAI'] } });
    const res = await getStory(target.id, NOW);
    expect(res.kind === 'story' && res.story.related.map((r) => r.title)).toEqual([
      'Nvidia and TSMC deal',
      'TSMC capacity',
    ]);
  });

  it('follows merged ids and reports unknown ones', async () => {
    const keep = await story('Kept');
    const goneId = '0b6f3f9e-5a59-4a5e-9d0e-2f1f6d7c8a90';
    await getDb().insert(clusterMerges).values({ fromId: goneId, intoId: keep.id });
    expect(await getStory(goneId, NOW)).toEqual({ kind: 'merged', id: keep.id });
    expect(await getStory('5f0c2b1e-0000-4000-8000-000000000000', NOW)).toEqual({
      kind: 'missing',
    });
    expect(await getStory('not-a-uuid', NOW)).toEqual({ kind: 'missing' });
  });
});

describe('getTop5', () => {
  it('falls back to the hottest eligible stories, two per category at most', async () => {
    await story('AI one', { hotScore: 9 });
    await story('AI two', { hotScore: 8 });
    await story('AI three', { hotScore: 7 });
    await story('Security one', { hotScore: 6, category: 'Security' });
    await story('Promo', { hotScore: 10, extra: { isPromotional: true } });
    await story('Too old', { hotScore: 10, hoursOld: 40 });
    await story('Cold', { hotScore: 0 });
    const shared = await story('Shared already', { hotScore: 9.5, category: 'Research' });
    await getDb()
      .insert(shares)
      .values({ clusterId: shared.id, channel: 'whatsapp', sharedAt: hoursAgo(24) });

    const top = await getTop5(NOW);
    expect(top.basis).toBe('hot');
    expect(top.picks.map((p) => [p.rank, p.story.title])).toEqual([
      [1, 'AI one'],
      [2, 'AI two'],
      [3, 'Security one'],
    ]);
  });

  it("uses today's snapshot with hooks, and who shared it last", async () => {
    const a = await story('Pick A', { hotScore: 1 });
    const b = await story('Pick B', { hotScore: 5 });
    const old = await story('Yesterday pick', { hotScore: 9 });
    await getDb()
      .insert(topPicks)
      .values([
        { snapshotAt: hoursAgo(30), rank: 1, clusterId: old.id, shareScore: 0.9 },
        { snapshotAt: hoursAgo(1), rank: 1, clusterId: a.id, shareScore: 0.8, hook: 'Why A' },
        { snapshotAt: hoursAgo(1), rank: 2, clusterId: b.id, shareScore: 0.7, hook: null },
      ]);
    await getDb()
      .insert(shares)
      .values([
        { clusterId: a.id, channel: 'whatsapp', nickname: 'Asha', sharedAt: hoursAgo(0.5) },
        { clusterId: a.id, channel: 'copy', nickname: 'Ravi', sharedAt: hoursAgo(0.9) },
      ]);
    const top = await getTop5(NOW);
    expect(top).toMatchObject({ basis: 'picks', snapshotAt: hoursAgo(1).toISOString() });
    expect(top.picks.map((p) => [p.story.title, p.hook, p.lastShared?.nickname ?? null])).toEqual([
      ['Pick A', 'Why A', 'Asha'],
      ['Pick B', null, null],
    ]);
  });
});

describe('getFeedMeta / getSourcesHealth', () => {
  it('reports the last successful ingest or rank run', async () => {
    expect(await getFeedMeta()).toEqual({ updatedAt: null });
    await story('Something');
    expect((await getFeedMeta()).updatedAt).toBe(hoursAgo(2).toISOString());
    await getDb()
      .insert(jobRuns)
      .values([
        { job: 'rank', status: 'ok', startedAt: hoursAgo(1), finishedAt: hoursAgo(0.9) },
        { job: 'rank', status: 'error', startedAt: hoursAgo(0.5), finishedAt: hoursAgo(0.4) },
        { job: 'classify', status: 'ok', startedAt: hoursAgo(0.2), finishedAt: hoursAgo(0.1) },
      ]);
    expect((await getFeedMeta()).updatedAt).toBe(hoursAgo(0.9).toISOString());
  });

  it('maps each source to a health status', async () => {
    await getDb()
      .delete(sources)
      .where(sql`true`);
    await addSource({
      slug: 'good',
      lastStatus: 'ok',
      lastItemCount: 20,
      config: { official: true },
    });
    await addSource({ slug: 'broken', lastStatus: 'error', lastError: 'HTTP 500 for https://x' });
    await addSource({ slug: 'off', enabled: false, disabledReason: 'HTTP 429 to our bot' });
    await addSource({ slug: 'unset', lastStatus: 'skipped' });
    const good = (await getDb().select().from(sources).where(eq(sources.slug, 'good')))[0]!;
    await addArticle(good, { title: 'Fresh', fetchedAt: hoursAgo(1) });
    await addArticle(good, { title: 'Stale', fetchedAt: hoursAgo(30) });

    const health = await getSourcesHealth(NOW);
    expect(health.map((h) => [h.slug, h.status, h.note, h.articles24h, h.official])).toEqual([
      ['broken', 'failing', 'HTTP 500 for https://x', 0, false],
      ['good', 'ok', null, 1, true],
      ['off', 'disabled', 'HTTP 429 to our bot', 0, false],
      ['unset', 'skipped', 'Not configured', 0, false],
    ]);
  });
});
