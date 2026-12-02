import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { articles, clusters, sources as sourcesTable } from '../db/schema';
import type { EngagementPoint } from '../shared/domain';
import type * as Sources from '../sources';
import { fetchBlueskyPostCounts, fetchHfPaperCounts, fetchHnCounts } from '../sources';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource } from '../test/fixtures';
import { refreshEngagement } from './engagement';

vi.mock('../sources', async (importOriginal) => ({
  ...(await importOriginal<typeof Sources>()),
  fetchHnCounts: vi.fn(),
  fetchHfPaperCounts: vi.fn(),
  fetchBlueskyPostCounts: vi.fn(),
}));

const NOW = new Date('2026-12-03T06:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const article = async (id: number) =>
  (await getDb().select().from(articles).where(eq(articles.id, id)))[0]!;
const history = async (id: string) =>
  ((await getDb().select().from(clusters).where(eq(clusters.id, id)))[0]!.hotComponents.history ??
    []) as EngagementPoint[];

async function setup() {
  const hn = await addSource({ slug: 'hacker-news', type: 'hn' });
  await addSource({ slug: 'hf-papers', type: 'hf_papers', url: 'https://hf.example.com/api' });
  await addSource({ slug: 'bluesky', type: 'bluesky', url: 'https://bsky.example.com' });
  const young = await addCluster({
    title: 'Young story',
    firstSeenAt: hoursAgo(5),
    sourceCount: 2,
  });
  const old = await addCluster({ title: 'Old story', firstSeenAt: hoursAgo(60) });
  const a1 = await addArticle(hn, {
    title: 'Young story on HN',
    clusterId: young.id,
    engagement: { hn: { id: 101, points: 10, comments: 2 }, gh: { starsToday: 50 } },
  });
  const a2 = await addArticle(hn, {
    title: 'Young paper',
    clusterId: young.id,
    engagement: { hf: { upvotes: 5, paperId: '2512.0001' } },
  });
  const a3 = await addArticle(hn, {
    title: 'Old story on HN',
    clusterId: old.id,
    engagement: { hn: { id: 999, points: 400, comments: 90 } },
  });
  return { hn, young, old, a1, a2, a3 };
}

beforeEach(async () => {
  await resetDb();
  vi.mocked(fetchHnCounts).mockReset();
  vi.mocked(fetchHfPaperCounts).mockReset();
  vi.mocked(fetchBlueskyPostCounts).mockReset();
  vi.mocked(fetchHnCounts).mockResolvedValue({
    counts: new Map([[101, { points: 55, comments: 9 }]]),
    warnings: [],
  });
  vi.mocked(fetchHfPaperCounts).mockResolvedValue(
    new Map([['2512.0001', { upvotes: 12, comments: 1 }]]),
  );
  vi.mocked(fetchBlueskyPostCounts).mockResolvedValue(null);
});
afterAll(closeDb);

describe('refreshEngagement', () => {
  it('refreshes HN and HF counts for young clusters and records a history point', async () => {
    const { young, old, a1, a2, a3 } = await setup();
    const res = await refreshEngagement({ now: NOW });

    expect(fetchHnCounts).toHaveBeenCalledWith([101]);
    expect(fetchHfPaperCounts).toHaveBeenCalledWith('https://hf.example.com/api', [
      '2026-12-03',
      '2026-12-02',
      '2026-12-01',
    ]);
    expect(res).toMatchObject({
      articles: 2,
      updated: 2,
      hn: { stories: 1, found: 1, changed: 1 },
      hf: { papers: 1, found: 1, changed: 1 },
      bsky: { posts: 0 },
      history: 1,
    });
    expect((await article(a1.id)).engagement).toEqual({
      hn: { id: 101, points: 55, comments: 9 },
      gh: { starsToday: 50 },
    });
    expect((await article(a2.id)).engagement.hf).toEqual({
      upvotes: 12,
      comments: 1,
      paperId: '2512.0001',
    });
    expect((await article(a3.id)).engagement.hn?.points).toBe(400);
    expect(await history(young.id)).toEqual([
      { t: NOW.toISOString(), sources: 2, hn: 55, hnc: 9, gh: 50, hf: 12 },
    ]);
    expect(await history(old.id)).toEqual([]);
  });

  it('keeps the last 12 history points', async () => {
    const { young } = await setup();
    const points = Array.from({ length: 12 }, (_, i) => ({
      t: hoursAgo(12 - i).toISOString(),
      sources: i,
    }));
    await getDb()
      .update(clusters)
      .set({ hotComponents: { coverage: 1, history: points } })
      .where(eq(clusters.id, young.id));
    await refreshEngagement({ now: NOW });
    const h = await history(young.id);
    expect(h).toHaveLength(12);
    expect(h[0]).toEqual(points[1]);
    expect(h[11]).toMatchObject({ t: NOW.toISOString(), hn: 55 });
    const [row] = await getDb().select().from(clusters).where(eq(clusters.id, young.id));
    expect(row!.hotComponents.coverage).toBe(1); // the rank job's components are kept
  });

  it('skips services whose source is disabled and survives one that fails', async () => {
    const { young } = await setup();
    await getDb().update(sourcesTable).set({ enabled: false }).where(eq(sourcesTable.type, 'hn'));
    vi.mocked(fetchHfPaperCounts).mockRejectedValue(new Error('HF is down'));
    const res = await refreshEngagement({ now: NOW });
    expect(fetchHnCounts).not.toHaveBeenCalled();
    expect(res.hn.skipped).toBe('source disabled');
    expect(res.hf.error).toContain('HF is down');
    expect(res.updated).toBe(0);
    expect(await history(young.id)).toHaveLength(1);
  });

  it('raises Bluesky counts from the known posts but never lowers them', async () => {
    const { hn, young } = await setup();
    const post = await addArticle(hn, {
      title: 'Young story on Bluesky',
      clusterId: young.id,
      engagement: {
        bsky: {
          likes: 30,
          reposts: 5,
          replies: 1,
          quotes: 0,
          posts: 3,
          uris: ['at://1', 'at://2'],
        },
      },
    });
    vi.mocked(fetchBlueskyPostCounts).mockResolvedValue(
      new Map([
        ['at://1', { likes: 40, reposts: 2, replies: 0, quotes: 0 }],
        ['at://2', { likes: 10, reposts: 1, replies: 3, quotes: 1 }],
      ]),
    );
    const res = await refreshEngagement({ now: NOW });
    expect(fetchBlueskyPostCounts).toHaveBeenCalledWith(
      ['at://1', 'at://2'],
      'https://bsky.example.com',
    );
    expect(res.bsky).toMatchObject({ posts: 2, found: 2, changed: 1 });
    expect((await article(post.id)).engagement.bsky).toEqual({
      likes: 50,
      reposts: 5,
      replies: 3,
      quotes: 1,
      posts: 3,
      uris: ['at://1', 'at://2'],
    });
  });

  it('reports a missing Bluesky login as skipped', async () => {
    const { hn, young } = await setup();
    await addArticle(hn, {
      title: 'Young story on Bluesky',
      clusterId: young.id,
      engagement: {
        bsky: { likes: 1, reposts: 0, replies: 0, quotes: 0, posts: 1, uris: ['at://1'] },
      },
    });
    const res = await refreshEngagement({ now: NOW });
    expect(res.bsky.skipped).toContain('BLUESKY_HANDLE');
  });
});
