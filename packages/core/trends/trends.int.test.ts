import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { entityCounts } from '../db/schema';
import { resetDb } from '../test/db';
import { addCluster } from '../test/fixtures';
import { getTrends, runTrends, topTrendTerms } from './index';

const NOW = new Date('2026-12-03T12:30:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

beforeEach(resetDb);
afterAll(closeDb);

describe('runTrends', () => {
  it('counts entities per hour, scores them against their baseline and keeps a snapshot', async () => {
    // Gemini 4: three stories today (one spelled in lower case), never before.
    await addCluster({
      title: 'Gemini 4 launches',
      entities: ['Gemini 4', 'Google'],
      firstSeenAt: hoursAgo(2),
    });
    await addCluster({
      title: 'Gemini 4 benchmarks',
      entities: ['Gemini 4'],
      firstSeenAt: hoursAgo(5),
    });
    await addCluster({
      title: 'gemini 4 hands-on',
      entities: ['gemini 4'],
      firstSeenAt: hoursAgo(9),
    });
    // Google: two stories today, but it shows up every day.
    await addCluster({ title: 'Google earnings', entities: ['Google'], firstSeenAt: hoursAgo(20) });
    // A story that isn't about tech doesn't count.
    await addCluster({
      title: 'Cricket',
      entities: ['Gemini 4'],
      firstSeenAt: hoursAgo(3),
      isTechRelevant: false,
    });
    // Older hourly counts (outside the recount window) stay as they are: Google's baseline.
    const db = getDb();
    await db.insert(entityCounts).values(
      Array.from({ length: 7 }, (_, d) => ({
        entity: 'google',
        hour: new Date(Math.floor(hoursAgo(50 + d * 24).getTime() / 3_600_000) * 3_600_000),
        clusterCount: 3,
      })),
    );

    const result = await runTrends({ now: NOW });
    expect(result.top).toEqual(['Gemini 4']);

    const trends = await getTrends();
    expect(trends.map((t) => [t.entity, t.count24h, t.isNew])).toEqual([
      ['Gemini 4', 3, true],
      ['Google', 2, false],
    ]);
    expect(trends[0]?.sparkline).toEqual([0, 0, 0, 0, 0, 0, 3]);
    expect(trends[1]?.risingScore).toBeLessThanOrEqual(0);
    // Only entities that are actually rising go into the digest.
    await expect(topTrendTerms()).resolves.toEqual(['Gemini 4']);
  });

  it('returns nothing before the first run', async () => {
    await expect(getTrends()).resolves.toEqual([]);
    await expect(topTrendTerms()).resolves.toEqual([]);
  });
});
