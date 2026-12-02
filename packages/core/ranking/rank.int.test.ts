import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { clusters, reactions, type Cluster, type Source } from '../db/schema';
import { clearSettingsCache, setSetting } from '../settings';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource } from '../test/fixtures';
import { claimBreaking } from './breaking';
import { rankClusters, type RankedCluster } from './rank';

const NOW = new Date('2026-12-03T06:30:00Z'); // 12:00 IST
const hoursAgo = (h: number, from = NOW) => new Date(from.getTime() - h * 3_600_000);
const load = async (id: string) =>
  (await getDb().select().from(clusters).where(eq(clusters.id, id)))[0]!;

/** A cluster covered by `outlets` distinct outlets, first seen `hoursOld` ago. */
async function story(
  source: Source,
  title: string,
  outlets: number,
  hoursOld: number,
  extra: Partial<Cluster> = {},
): Promise<Cluster> {
  const c = await addCluster({
    title,
    firstSeenAt: hoursAgo(hoursOld),
    earliestPublishedAt: hoursAgo(hoursOld),
    sourceCount: outlets,
    ...extra,
  });
  for (let i = 0; i < outlets; i++) {
    await addArticle(source, {
      title: `${title} (${i})`,
      clusterId: c.id,
      outletDomain: `outlet${i}.example.com`,
      publishedAt: hoursAgo(hoursOld),
      fetchedAt: hoursAgo(hoursOld),
    });
  }
  return c;
}

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
});
afterAll(closeDb);

describe('rankClusters', () => {
  it('scores the 72 h window and writes score, percentile, components and chips', async () => {
    const src = await addSource({ slug: 'wire', weight: 1.2 });
    const big = await story(src, 'Big story', 5, 2, {
      hotComponents: { history: [{ t: hoursAgo(1).toISOString(), sources: 4 }] },
    });
    const small = await story(src, 'Small story', 1, 2);
    const stale = await story(src, 'Stale story', 3, 50, { hotDisplay: 60 });
    const old = await story(src, 'Old story', 3, 80, { hotDisplay: 40, hotScore: 0.5 });

    const res = await rankClusters({ now: NOW });
    expect(res.ranked).toBe(3);
    expect(res.displayed).toBe(2);
    expect(res.clusters.map((c) => c.title)).toEqual(['Big story', 'Stale story', 'Small story']);

    const b = await load(big.id);
    expect(b.hotScore).toBeGreaterThan(0);
    expect(b.hotDisplay).toBe(100);
    expect(b.peakHotScore).toBe(b.hotScore);
    expect(b.rankedAt).toEqual(NOW);
    expect(b.whyHot).toEqual(['Covered by 5 sources']);
    expect(b.hotComponents.coverage).toBeCloseTo(Math.log(5), 3);
    expect(b.hotComponents.authority).toBeCloseTo(1.2, 5);
    // The engagement job's history survives a re-rank.
    expect(b.hotComponents.history).toHaveLength(1);

    expect((await load(small.id)).hotDisplay).toBe(0);
    // Ranked but older than 48 h: no hot meter.
    expect(await load(stale.id)).toMatchObject({ hotDisplay: 0 });
    // Outside the window entirely: untouched score, meter switched off.
    expect(await load(old.id)).toMatchObject({ hotDisplay: 0, hotScore: 0.5, rankedAt: null });
  });

  it('keeps the peak score when a story cools', async () => {
    const src = await addSource({ slug: 'wire' });
    const c = await story(src, 'Cooling story', 3, 1);
    await rankClusters({ now: NOW });
    const peak = (await load(c.id)).hotScore;
    await rankClusters({ now: hoursAgo(-10) });
    const later = await load(c.id);
    expect(later.hotScore).toBeLessThan(peak);
    expect(later.peakHotScore).toBe(peak);
  });

  it('reads the ranking weights from settings', async () => {
    const src = await addSource({ slug: 'wire', weight: 1.2 });
    const one = await story(src, 'One outlet', 1, 2);
    const five = await story(src, 'Five outlets', 5, 2);
    await setSetting('ranking_weights', { coverage: 0 });
    await rankClusters({ now: NOW });
    expect((await load(one.id)).hotScore).toBeCloseTo((await load(five.id)).hotScore, 10);
  });

  it('counts reactions once per device', async () => {
    const src = await addSource({ slug: 'wire' });
    const c = await story(src, 'Liked story', 1, 2);
    await getDb()
      .insert(reactions)
      .values([
        { clusterId: c.id, deviceId: 'd1', emoji: 'fire' },
        { clusterId: c.id, deviceId: 'd1', emoji: 'brain' },
        { clusterId: c.id, deviceId: 'd2', emoji: 'fire' },
      ]);
    await rankClusters({ now: NOW });
    const ranked = await load(c.id);
    expect(ranked.hotComponents).toMatchObject({ uniqueReactors: 2, groupBoost: 1.1 });
    expect(ranked.whyHot).toEqual(['Your group likes this']);
  });
});

describe('claimBreaking', () => {
  const ranked = (c: Cluster, hotScore: number): RankedCluster => ({
    id: c.id,
    title: c.title,
    category: c.category,
    sourceCount: 7,
    hotScore,
    hotDisplay: 99,
    whyHot: ['Covered by 7 sources'],
    components: { ageH: 2 },
    displayed: true,
    isPromotional: false,
    isTechRelevant: true,
    breakingAlertedAt: null,
  });

  it('claims one story per run, two per IST day, never the same story twice', async () => {
    const a = await addCluster({ title: 'Story A' });
    const b = await addCluster({ title: 'Story B' });
    const c = await addCluster({ title: 'Story C' });
    const list = [ranked(a, 3), ranked(b, 2), ranked(c, 1)];

    expect(await claimBreaking(list, NOW)).toMatchObject({ clusterId: a.id, title: 'Story A' });
    expect((await load(a.id)).breakingAlertedAt).toEqual(NOW);
    // The in-memory list is stale (A looks unalerted): the DB check still skips A.
    const later = hoursAgo(-0.25);
    expect((await claimBreaking(list, later))?.clusterId).toBe(b.id);
    expect(await claimBreaking(list, hoursAgo(-0.5))).toBeNull(); // 2 today
    expect((await load(c.id)).breakingAlertedAt).toBeNull();

    const tomorrowNoon = hoursAgo(-24);
    expect((await claimBreaking(list, tomorrowNoon))?.clusterId).toBe(c.id);
  });

  it('stays silent during quiet hours', async () => {
    const a = await addCluster({ title: 'Story A' });
    const night = new Date('2026-12-03T18:00:00Z'); // 23:30 IST
    expect(await claimBreaking([ranked(a, 3)], night)).toBeNull();
    expect((await load(a.id)).breakingAlertedAt).toBeNull();
  });
});
