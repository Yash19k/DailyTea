import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { articles, clusters, digests, jobRuns, quizzes, rateLimits, shares } from '../db/schema';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource } from '../test/fixtures';
import { runCleanup } from './cleanup';

const NOW = new Date('2026-12-03T21:30:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

beforeEach(resetDb);
afterAll(closeDb);

describe('runCleanup', () => {
  it('clears old article text and deletes stale clusters unless shared, in a digest or a quiz', async () => {
    const db = getDb();
    const src = await addSource({ slug: 'wire' });
    const stale = await addCluster({ title: 'Stale story', lastUpdatedAt: daysAgo(61) });
    const shared = await addCluster({ title: 'Shared story', lastUpdatedAt: daysAgo(90) });
    const digested = await addCluster({ title: 'Digest story', lastUpdatedAt: daysAgo(90) });
    const quizzed = await addCluster({ title: 'Quiz story', lastUpdatedAt: daysAgo(90) });
    const fresh = await addCluster({ title: 'Fresh story', lastUpdatedAt: daysAgo(59) });

    const oldText = await addArticle(src, {
      title: 'Stale story',
      clusterId: stale.id,
      contentText: 'old text',
      fetchedAt: daysAgo(61),
    });
    const sharedArticle = await addArticle(src, {
      title: 'Shared story',
      clusterId: shared.id,
      contentText: 'shared text',
      fetchedAt: daysAgo(90),
    });
    const recentText = await addArticle(src, {
      title: 'Fresh story',
      clusterId: fresh.id,
      contentText: 'recent text',
      fetchedAt: daysAgo(13),
    });
    const neverClustered = await addArticle(src, { title: 'Broken page', fetchedAt: daysAgo(70) });

    await db.insert(shares).values({ clusterId: shared.id, channel: 'whatsapp', nickname: 'Riya' });
    await db.insert(digests).values({
      date: '2026-09-01',
      clusterIds: [digested.id],
      whatsappText: 'digest',
    });
    await db.insert(quizzes).values({
      weekStart: '2026-08-31',
      questions: [
        {
          question: 'Q?',
          options: ['a', 'b', 'c', 'd'],
          correctIndex: 0,
          explanation: 'e',
          clusterId: quizzed.id,
          supportingSentence: 's',
        },
      ],
    });

    const result = await runCleanup({ now: NOW });
    expect(result).toMatchObject({ clustersDeleted: 1, articlesDeleted: 2, contentCleared: 1 });

    const left = await db
      .select({ id: clusters.id })
      .from(clusters)
      .where(inArray(clusters.id, [stale.id, shared.id, digested.id, quizzed.id, fresh.id]));
    expect(left.map((r) => r.id).sort()).toEqual(
      [shared.id, digested.id, quizzed.id, fresh.id].sort(),
    );

    const arts = await db
      .select({ id: articles.id, text: articles.contentText })
      .from(articles)
      .orderBy(articles.id);
    // The stale cluster's article and the never-clustered one are gone; the shared story's
    // article stays but loses its text; recent text is kept.
    expect(arts).toEqual([
      { id: sharedArticle.id, text: null },
      { id: recentText.id, text: 'recent text' },
    ]);
    expect(arts.some((a) => a.id === oldText.id || a.id === neverClustered.id)).toBe(false);
  });

  it('closes runs that never finished and prunes old job runs and rate-limit windows', async () => {
    const db = getDb();
    const [hung] = await db
      .insert(jobRuns)
      .values({
        job: 'rank',
        status: 'running',
        startedAt: new Date(NOW.getTime() - 2 * 3_600_000),
      })
      .returning({ id: jobRuns.id });
    const [active] = await db
      .insert(jobRuns)
      .values({ job: 'classify', status: 'running', startedAt: new Date(NOW.getTime() - 60_000) })
      .returning({ id: jobRuns.id });
    await db.insert(jobRuns).values({ job: 'rank', status: 'ok', startedAt: daysAgo(31) });
    await db.insert(rateLimits).values([
      { key: 'old', windowStart: daysAgo(3), count: 1 },
      { key: 'new', windowStart: daysAgo(0), count: 1 },
    ]);

    const result = await runCleanup({ now: NOW });
    expect(result).toMatchObject({ staleRunsClosed: 1, jobRunsDeleted: 1, rateLimitsDeleted: 1 });

    const [h] = await db.select().from(jobRuns).where(eq(jobRuns.id, hung!.id));
    expect(h).toMatchObject({ status: 'error' });
    expect(h?.error).toMatch(/timed out or crashed/);
    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, active!.id));
    expect(a?.status).toBe('running');
  });
});
