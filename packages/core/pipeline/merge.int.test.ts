import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import {
  articles,
  clusterMerges,
  clusters,
  digests,
  reactions,
  shares,
  summaries,
  topPicks,
  type Source,
} from '../db/schema';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource, unitVector } from '../test/fixtures';
import { refreshCluster } from './cluster';
import { mergeDuplicateClusters, resolveMergedClusterId } from './merge';

const NOW = new Date('2026-12-03T06:00:00Z');
const T = { high: 0.86, low: 0.78 };
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let seq = 0;
/** A cluster holding one article per title (each from its own outlet), refreshed like the pipeline does. */
async function story(
  source: Source,
  titles: string[],
  opts: { hoursOld?: number; embedding?: number[]; updatedHoursAgo?: number } = {},
): Promise<string> {
  const hoursOld = opts.hoursOld ?? 3;
  const c = await addCluster({
    title: titles[0]!,
    firstSeenAt: hoursAgo(hoursOld),
    lastUpdatedAt: hoursAgo(opts.updatedHoursAgo ?? 1),
  });
  for (const title of titles) {
    seq++;
    await addArticle(source, {
      title,
      clusterId: c.id,
      outletDomain: `outlet${seq}.example.com`,
      publishedAt: hoursAgo(hoursOld),
      fetchedAt: hoursAgo(hoursOld),
      contentStatus: 'ok',
      embedding: opts.embedding ?? null,
    });
  }
  const at = hoursAgo(opts.updatedHoursAgo ?? 1);
  await getDb().transaction((tx) => refreshCluster(tx, c.id, at));
  return c.id;
}

const clusterRow = async (id: string) =>
  (await getDb().select().from(clusters).where(eq(clusters.id, id)))[0];

beforeEach(resetDb);
afterAll(closeDb);

describe('mergeDuplicateClusters', () => {
  it('folds a stray cluster into the story and moves everything that pointed at it', async () => {
    const src = await addSource({ slug: 'wire' });
    const keep = await story(src, [
      'OpenAI rolls out Dots, its new AI agent, to ChatGPT users',
      'OpenAI launches Dots agent for ChatGPT Plus',
      'ChatGPT gets Dots, an agent that books and buys for you',
    ]);
    const drop = await story(src, ['OpenAI launches Dots agent in ChatGPT'], { hoursOld: 2 });
    const db = getDb();
    await db
      .update(clusters)
      .set({ breakingAlertedAt: hoursAgo(1), peakHotScore: 9, entities: ['Dots'] })
      .where(eq(clusters.id, drop));
    await db.insert(reactions).values([
      { clusterId: keep, deviceId: 'd1', emoji: 'fire' },
      { clusterId: drop, deviceId: 'd1', emoji: 'fire' }, // duplicate of d1's 🔥
      { clusterId: drop, deviceId: 'd2', emoji: 'eyes' },
    ]);
    await db.insert(shares).values({ clusterId: drop, channel: 'whatsapp', deviceId: 'd2' });
    await db.insert(topPicks).values([
      { snapshotAt: hoursAgo(2), rank: 1, clusterId: keep, shareScore: 0.8 },
      { snapshotAt: hoursAgo(2), rank: 2, clusterId: drop, shareScore: 0.7 },
      { snapshotAt: hoursAgo(1), rank: 3, clusterId: drop, shareScore: 0.6 },
    ]);
    await db.insert(digests).values({ date: '2026-12-03', clusterIds: [drop], whatsappText: 'x' });
    await db.insert(summaries).values({
      clusterId: drop,
      mode: 'tldr',
      content: {},
      model: 'mock',
      contentVersion: 1,
    });
    // An older merge already pointed at the stray cluster.
    const ancient = '00000000-0000-4000-8000-000000000001';
    await db.insert(clusterMerges).values({ fromId: ancient, intoId: drop });

    const res = await mergeDuplicateClusters({ now: NOW, thresholds: T });
    expect(res).toMatchObject({
      merged: 1,
      pairs: [{ keepId: keep, dropId: drop, rule: 'lexical' }],
    });

    expect(await clusterRow(drop)).toBeUndefined();
    const kept = (await clusterRow(keep))!;
    expect(kept).toMatchObject({
      articleCount: 4,
      sourceCount: 4,
      breakingAlertedAt: hoursAgo(1),
      peakHotScore: 9,
      lastUpdatedAt: NOW,
      firstSeenAt: hoursAgo(3),
    });
    expect(kept.entities).toEqual(expect.arrayContaining(['Dots']));
    const members = await db.select().from(articles).where(eq(articles.clusterId, keep));
    expect(members).toHaveLength(4);

    const reacts = await db.select().from(reactions);
    expect(reacts.map((r) => [r.clusterId, r.deviceId, r.emoji]).sort()).toEqual(
      [
        [keep, 'd1', 'fire'],
        [keep, 'd2', 'eyes'],
      ].sort(),
    );
    expect((await db.select().from(shares))[0]!.clusterId).toBe(keep);
    const picks = await db.select().from(topPicks);
    expect(picks.map((p) => [p.rank, p.clusterId]).sort()).toEqual([
      [1, keep],
      [3, keep],
    ]);
    expect((await db.select().from(digests))[0]!.clusterIds).toEqual([keep]);
    expect(await db.select().from(summaries)).toHaveLength(0);

    expect(await resolveMergedClusterId(drop)).toBe(keep);
    expect(await resolveMergedClusterId(ancient)).toBe(keep);
    expect(await resolveMergedClusterId(keep)).toBeNull();
  });

  it('leaves different stories about the same company alone', async () => {
    const src = await addSource({ slug: 'wire' });
    await story(src, [
      'Nvidia unveils Rubin chips at its GTC keynote',
      'Nvidia shows Rubin GPUs at GTC',
    ]);
    await story(src, ['Nvidia shares slide after export probe widens']);
    const res = await mergeDuplicateClusters({ now: NOW, thresholds: T });
    expect(res).toMatchObject({ checked: 2, merged: 0 });
  });

  it('merges clusters whose centroids are nearly identical', async () => {
    const src = await addSource({ slug: 'wire' });
    const a = await story(src, ['Startup ships a faster database engine', 'Fast new DB engine'], {
      embedding: unitVector({ 0: 1, 1: 0.1 }),
    });
    const b = await story(src, ['Analytics gets a speed boost from new storage core'], {
      embedding: unitVector({ 0: 1, 1: 0.12 }),
    });
    const res = await mergeDuplicateClusters({ now: NOW, thresholds: T });
    expect(res.pairs).toEqual([
      expect.objectContaining({ keepId: a, dropId: b, rule: 'semantic' }),
    ]);
  });

  it('only checks clusters updated since the given time', async () => {
    const src = await addSource({ slug: 'wire' });
    await story(src, ['OpenAI launches Dots agent for ChatGPT Plus', 'OpenAI Dots agent ChatGPT'], {
      updatedHoursAgo: 5,
    });
    await story(src, ['OpenAI launches Dots agent in ChatGPT'], { updatedHoursAgo: 4 });
    expect(
      (await mergeDuplicateClusters({ now: NOW, since: hoursAgo(2), thresholds: T })).checked,
    ).toBe(0);
    expect((await mergeDuplicateClusters({ now: NOW, thresholds: T })).merged).toBe(1);
  });
});
