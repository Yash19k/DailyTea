import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { digests, shares, topPicks, trends, type Source } from '../db/schema';
import { resetDb } from '../test/db';
import { addSource, addStory } from '../test/fixtures';
import { NotFoundError, ValidationError } from '../util/errors';
import {
  buildDigest,
  getDigest,
  listDigests,
  markDigestPosted,
  recordDigestShare,
  runDigest,
  saveDigest,
} from './service';

const NOW = new Date('2026-12-03T03:00:00Z'); // 08:30 IST
const TODAY = '2026-12-03';
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let source: Source;

/** Three stories in today's share-picker snapshot, plus a rising trend term. */
async function seedTopPicks() {
  const a = await addStory(source, 'Gemini 4 ships', {
    now: NOW,
    cluster: { hotScore: 5, sourceCount: 4 },
    article: { url: 'https://a.example.com/gemini-4' },
  });
  const b = await addStory(source, 'Rust 2.0 announced', { now: NOW, cluster: { hotScore: 3 } });
  const c = await addStory(source, 'India AI mission funds 10 labs', {
    now: NOW,
    cluster: { hotScore: 2, category: 'India Tech' },
  });
  await getDb()
    .insert(topPicks)
    .values([
      {
        snapshotAt: hoursAgo(0.5),
        rank: 1,
        clusterId: a.id,
        shareScore: 0.9,
        hook: 'The model everyone will try today',
      },
      { snapshotAt: hoursAgo(0.5), rank: 2, clusterId: b.id, shareScore: 0.8, hook: null },
      {
        snapshotAt: hoursAgo(0.5),
        rank: 3,
        clusterId: c.id,
        shareScore: 0.7,
        hook: 'Grants for campus labs',
      },
    ]);
  await getDb()
    .insert(trends)
    .values([
      {
        computedAt: hoursAgo(1),
        entity: 'Gemini 4',
        count24h: 6,
        baselineDaily: 0,
        risingScore: 6,
        isNew: true,
        sparkline: [0, 0, 0, 0, 0, 0, 6],
      },
      {
        computedAt: hoursAgo(1),
        entity: 'Google',
        count24h: 2,
        baselineDaily: 3,
        risingScore: -0.5,
        isNew: false,
        sparkline: [3, 3, 3, 3, 3, 3, 2],
      },
    ]);
  return [a, b, c];
}

beforeEach(async () => {
  await resetDb();
  source = await addSource({ slug: 'wire' });
});
afterAll(closeDb);

describe('buildDigest', () => {
  it("builds today's message from the Top 5 snapshot and rising trend terms", async () => {
    const [a] = await seedTopPicks();
    const built = await buildDigest(NOW);
    expect(built.date).toBe(TODAY);
    expect(built.items.map((i) => [i.title, i.hook])).toEqual([
      ['Gemini 4 ships', 'The model everyone will try today'],
      ['Rust 2.0 announced', null],
      ['India AI mission funds 10 labs', 'Grants for campus labs'],
    ]);
    expect(built.items[0]).toMatchObject({
      clusterId: a!.id,
      url: 'https://a.example.com/gemini-4',
      storyUrl: `https://techpulse.test/story/${a!.id}`,
      sourceCount: 4,
    });
    expect(built.trendingTerms).toEqual(['Gemini 4']);
    const lines = built.whatsappText.split('\n');
    expect(lines[0]).toBe(`https://techpulse.test/digest/${TODAY}`);
    expect(lines[1]).toBe('☀️ *TechPulse · Top 5 for Thu, 3 Dec*');
    expect(built.whatsappText).toContain('📈 Trending: Gemini 4');
  });
});

describe('getDigest', () => {
  it("previews today's digest before it is built, and stores it when asked to", async () => {
    await seedTopPicks();
    const preview = await getDigest('today', { now: NOW });
    expect(preview).toMatchObject({ date: TODAY, status: 'preview', postedAt: null });
    expect(await getDb().select().from(digests)).toHaveLength(0);

    const stored = await getDigest('today', { now: NOW, materialize: true });
    expect(stored).toMatchObject({ date: TODAY, status: 'stored' });
    expect(stored.whatsappText).toBe(preview.whatsappText);
    await expect(getDigest(TODAY, { now: NOW })).resolves.toMatchObject({ status: 'stored' });
  });

  it('rejects bad dates and reports missing days', async () => {
    await expect(getDigest('yesterday', { now: NOW })).rejects.toBeInstanceOf(ValidationError);
    await expect(getDigest('2026-12-01', { now: NOW })).rejects.toBeInstanceOf(NotFoundError);
    // Nothing to send yet today either.
    await expect(getDigest('today', { now: NOW })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('runDigest', () => {
  it('stores the digest; without VAPID keys the reminder is skipped and can go out later', async () => {
    await seedTopPicks();
    const result = await runDigest({ now: NOW });
    expect(result).toMatchObject({ date: TODAY, items: 3, trending: ['Gemini 4'], updated: true });
    expect(result.push?.skipped).toMatch(/VAPID/);
    const [row] = await getDb().select().from(digests);
    expect(row).toMatchObject({ date: TODAY, pushSentAt: null });
    expect(row?.clusterIds).toHaveLength(3);
  });

  it('skips a day with no stories', async () => {
    const result = await runDigest({ now: NOW });
    expect(result).toMatchObject({ items: 0, skipped: 'no stories yet' });
    expect(await getDb().select().from(digests)).toHaveLength(0);
  });
});

describe('posting', () => {
  it('marks a digest posted once (idempotent) and freezes it', async () => {
    await seedTopPicks();
    const first = await markDigestPosted('today', 'bot', NOW);
    expect(first.alreadyPosted).toBe(false);
    expect(first.digest).toMatchObject({
      status: 'stored',
      postedVia: 'bot',
      postedAt: NOW.toISOString(),
    });

    // Its stories count as shared by the bot (out of the Top 5 for a week).
    const botShares = await getDb().select().from(shares);
    expect(botShares).toHaveLength(3);
    expect(new Set(botShares.map((r) => [r.channel, r.nickname].join()))).toEqual(
      new Set(['bot,']),
    );

    const again = await markDigestPosted(TODAY, 'bot', hoursAgo(-1));
    expect(again.alreadyPosted).toBe(true);
    expect(again.digest.postedAt).toBe(NOW.toISOString());
    expect(await getDb().select().from(shares)).toHaveLength(3);

    // A rebuild after posting changes nothing.
    const built = await buildDigest(NOW);
    const saved = await saveDigest({ ...built, whatsappText: 'changed' }, hoursAgo(-2));
    expect(saved.updated).toBe(false);
    expect(saved.row.whatsappText).toBe(first.digest.whatsappText);
  });

  it('"Posted it?" on the digest page shares every story once and marks it manual', async () => {
    const stories = await seedTopPicks();
    const res = await recordDigestShare({
      date: 'today',
      deviceId: 'dev-1',
      nickname: '  Asha ',
      now: NOW,
    });
    expect(res.alreadyPosted).toBe(false);
    expect(res.digest.postedVia).toBe('manual');
    const rows = await getDb().select().from(shares);
    expect(rows.map((r) => r.clusterId).sort()).toEqual(stories.map((s) => s.id).sort());
    expect(new Set(rows.map((r) => r.nickname))).toEqual(new Set(['Asha']));

    // A second tap (or the bot afterwards) doesn't share again.
    const again = await recordDigestShare({
      date: TODAY,
      deviceId: 'dev-2',
      nickname: 'Ravi',
      now: NOW,
    });
    expect(again.alreadyPosted).toBe(true);
    expect(await getDb().select().from(shares)).toHaveLength(3);
    await expect(markDigestPosted(TODAY, 'bot', NOW)).resolves.toMatchObject({
      alreadyPosted: true,
    });
  });
});

describe('listDigests', () => {
  it('lists the archive newest first and pages back', async () => {
    for (const date of ['2026-12-01', '2026-12-02', '2026-12-03']) {
      await getDb()
        .insert(digests)
        .values({
          date,
          clusterIds: [],
          items: [],
          whatsappText: `digest ${date}`,
          ...(date === '2026-12-02' ? { postedAt: NOW, postedVia: 'bot' as const } : {}),
        });
    }
    const all = await listDigests();
    expect(all.map((d) => d.date)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
    expect(all[1]).toMatchObject({ postedVia: 'bot' });
    const older = await listDigests({ before: '2026-12-02' });
    expect(older.map((d) => d.date)).toEqual(['2026-12-01']);
    await getDb().delete(digests).where(eq(digests.date, '2026-12-01'));
    expect(await listDigests({ limit: 1 })).toHaveLength(1);
  });
});
