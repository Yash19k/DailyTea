import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { articles, clusters } from '../db/schema';
import { resetDb } from '../test/db';
import { addArticle, addSource, unitVector } from '../test/fixtures';
import { clusterArticle } from './cluster';

const NOW = new Date('2026-12-03T06:00:00Z');
const T = { high: 0.86, low: 0.78 };
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const opts = { now: NOW, thresholds: T };

const clusterOf = async (id: string) =>
  (await getDb().select().from(clusters).where(eq(clusters.id, id)))[0]!;

beforeEach(resetDb);
afterAll(closeDb);

describe('clusterArticle', () => {
  it('groups one story from three outlets and recomputes the cluster', async () => {
    const tc = await addSource({ slug: 'techcrunch', weight: 1.2 });
    const verge = await addSource({ slug: 'verge', weight: 1.0 });
    const ndtv = await addSource({ slug: 'ndtv', weight: 0.9, defaultCategory: 'India Tech' });
    const a1 = await addArticle(ndtv, {
      title: 'Nvidia CEO Jensen Huang admits AI chips reached China',
      outletDomain: 'ndtv.com',
      publishedAt: hoursAgo(5),
      contentStatus: 'ok',
    });
    const a2 = await addArticle(tc, {
      title: 'Jensen Huang admits Nvidia chips were smuggled into China',
      outletDomain: 'techcrunch.com',
      publishedAt: hoursAgo(4),
      contentStatus: 'paywalled',
    });
    const a3 = await addArticle(verge, {
      title: 'Jensen Huang admits some Nvidia AI chips reached China despite curbs',
      outletDomain: 'theverge.com',
      publishedAt: hoursAgo(3),
      contentStatus: 'ok',
    });

    const first = await clusterArticle(a1.id, opts);
    expect(first.action).toBe('created');
    expect(await clusterArticle(a2.id, opts)).toMatchObject({
      action: 'joined',
      clusterId: first.clusterId,
      decision: { rule: 'lexical' },
    });
    expect((await clusterArticle(a3.id, opts)).clusterId).toBe(first.clusterId);

    const c = await clusterOf(first.clusterId);
    expect(c).toMatchObject({
      articleCount: 3,
      sourceCount: 3,
      // content ok first, then source weight: The Verge (1.0) beats NDTV (0.9);
      // TechCrunch (1.2) is paywalled.
      representativeArticleId: a3.id,
      title: a3.title,
      category: 'India Tech', // the creating source's default; classification refines it
      contentVersion: 1,
      centroid: null,
      lastUpdatedAt: NOW,
      earliestPublishedAt: hoursAgo(5),
    });
    expect([...c.sourceIds].sort()).toEqual([tc.id, verge.id, ndtv.id].sort());
    expect(c.entities).toEqual(expect.arrayContaining(['Nvidia', 'Jensen Huang']));
    expect(c.searchText).toContain('smuggled');
    const members = await getDb()
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.clusterId, c.id));
    expect(members).toHaveLength(3);
  });

  it('counts distinct outlets, not articles or feeds', async () => {
    const main = await addSource({ slug: 'tc-main' });
    const ai = await addSource({ slug: 'tc-ai' });
    const a1 = await addArticle(main, {
      title: 'Startup ships a faster database engine',
      outletDomain: 'techcrunch.com',
    });
    const a2 = await addArticle(ai, {
      title: 'Startup ships a faster database engine for analytics',
      outletDomain: 'techcrunch.com',
    });
    const { clusterId } = await clusterArticle(a1.id, opts);
    await clusterArticle(a2.id, opts);
    expect(await clusterOf(clusterId)).toMatchObject({ articleCount: 2, sourceCount: 1 });
  });

  it('bumps content_version once three new outlets have joined', async () => {
    const src = await addSource({ slug: 'wire' });
    const ids: number[] = [];
    for (const domain of ['a.com', 'b.com', 'c.com', 'd.com', 'e.com']) {
      const a = await addArticle(src, {
        title: 'Startup ships a faster database engine',
        outletDomain: domain,
      });
      ids.push(a.id);
    }
    const { clusterId } = await clusterArticle(ids[0]!, opts);
    for (const id of ids.slice(1, 3)) await clusterArticle(id, opts);
    expect(await clusterOf(clusterId)).toMatchObject({
      sourceCount: 3,
      contentVersion: 1,
      versionSourceCount: 1,
    });
    await clusterArticle(ids[3]!, opts);
    expect(await clusterOf(clusterId)).toMatchObject({
      sourceCount: 4,
      contentVersion: 2,
      versionSourceCount: 4,
    });
    await clusterArticle(ids[4]!, opts);
    expect(await clusterOf(clusterId)).toMatchObject({ sourceCount: 5, contentVersion: 2 });
  });

  it('starts separate clusters for different stories', async () => {
    const src = await addSource({ slug: 'wire' });
    const a1 = await addArticle(src, {
      title: 'Nvidia unveils Rubin chips at GTC',
      outletDomain: 'a.com',
    });
    const a2 = await addArticle(src, {
      title: 'Nvidia shares slide after export probe widens',
      outletDomain: 'b.com',
    });
    const c1 = await clusterArticle(a1.id, opts);
    const c2 = await clusterArticle(a2.id, opts);
    expect(c2.action).toBe('created');
    expect(c2.clusterId).not.toBe(c1.clusterId);
  });

  it('joins semantically and keeps the centroid at the mean of member vectors', async () => {
    const src = await addSource({ slug: 'wire' });
    const v1 = unitVector({ 0: 1 });
    const v2 = unitVector({ 0: 1, 1: 0.2 }); // cos ≈ 0.98 with v1
    const a1 = await addArticle(src, {
      title: 'Chipmaker posts a record quarter',
      outletDomain: 'a.com',
      embedding: v1,
    });
    const a2 = await addArticle(src, {
      title: 'Earnings beat lifts semiconductor stock',
      outletDomain: 'b.com',
      embedding: v2,
    });
    const a3 = await addArticle(src, {
      title: 'Chipmaker posts a record quarter again',
      outletDomain: 'c.com',
      embedding: unitVector({ 5: 1 }),
    });

    const c1 = await clusterArticle(a1.id, opts);
    const joined = await clusterArticle(a2.id, opts);
    expect(joined).toMatchObject({
      action: 'joined',
      clusterId: c1.clusterId,
      decision: { rule: 'semantic' },
    });
    expect(joined.decision!.similarity).toBeCloseTo(0.98, 2);
    const { centroid } = await clusterOf(c1.clusterId);
    v1.forEach((x, i) => expect(centroid![i]).toBeCloseTo((x + v2[i]!) / 2, 5));

    // Same words but an unrelated vector: below LOW, so it starts its own cluster.
    expect((await clusterArticle(a3.id, opts)).action).toBe('created');
  });

  it('is idempotent for articles that already have a cluster', async () => {
    const src = await addSource({ slug: 'wire' });
    const a = await addArticle(src, { title: 'Startup ships a faster database engine' });
    const first = await clusterArticle(a.id, opts);
    expect(await clusterArticle(a.id, opts)).toEqual({
      clusterId: first.clusterId,
      action: 'existing',
    });
  });

  it('only considers clusters updated in the last 72 hours', async () => {
    const src = await addSource({ slug: 'wire' });
    const title = 'Startup ships a faster database engine';
    const a1 = await addArticle(src, { title, outletDomain: 'a.com' });
    const a2 = await addArticle(src, { title, outletDomain: 'b.com' });
    const old = await clusterArticle(a1.id, { now: hoursAgo(80), thresholds: T });
    const fresh = await clusterArticle(a2.id, opts);
    expect(fresh.action).toBe('created');
    expect(fresh.clusterId).not.toBe(old.clusterId);
  });

  it('accumulates heuristic entities until the cluster is classified', async () => {
    const src = await addSource({ slug: 'wire' });
    const a1 = await addArticle(src, {
      title: 'Nvidia unveils Rubin chips at GTC',
      outletDomain: 'a.com',
    });
    const a2 = await addArticle(src, {
      title: 'Nvidia unveils Rubin chips at GTC, Jensen Huang says',
      outletDomain: 'b.com',
    });
    const a3 = await addArticle(src, {
      title: 'Nvidia unveils Rubin chips at GTC as Lisa Su watches',
      outletDomain: 'c.com',
    });
    const { clusterId } = await clusterArticle(a1.id, opts);
    await clusterArticle(a2.id, opts);
    expect((await clusterOf(clusterId)).entities).toEqual(['Nvidia', 'Rubin', 'Jensen Huang']);

    await getDb()
      .update(clusters)
      .set({ classifiedAt: NOW, entities: ['Nvidia', 'Rubin'] })
      .where(eq(clusters.id, clusterId));
    expect((await clusterArticle(a3.id, opts)).clusterId).toBe(clusterId);
    expect((await clusterOf(clusterId)).entities).toEqual(['Nvidia', 'Rubin']);
  });
});
