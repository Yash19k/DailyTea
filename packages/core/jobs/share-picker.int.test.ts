import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { clusters, summaries, topPicks, type NewCluster, type Source } from '../db/schema';
import { cardsById } from '../feed/cards';
import { recordShare } from '../group/shares';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { createMockProvider, itemsFromPrompt, setMockResponder } from '../llm/mock';
import { clearSettingsCache } from '../settings';
import type { Category } from '../shared/categories';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource, unitVector } from '../test/fixtures';
import { runSharePicker } from './share-picker';

const NOW = new Date('2026-12-03T06:30:00Z'); // 12:00 IST
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
/** The mock rubric (7, 6, 7, 8) averages 0.7: share_score = 0.55·hot + 0.45·0.7. */
const scoreOf = (hotDisplay: number) => 0.55 * (hotDisplay / 100) + 0.45 * 0.7;

let source: Source;

async function story(
  title: string,
  hotDisplay: number,
  category: Category,
  extra: Partial<NewCluster> = {},
) {
  const c = await addCluster({
    title,
    category,
    hotDisplay,
    hotScore: hotDisplay / 10,
    firstSeenAt: at(-3),
    lastUpdatedAt: at(-1),
    ...extra,
  });
  const a = await addArticle(source, {
    title,
    clusterId: c.id,
    excerpt: `${title}: what happened, who is affected and what comes next.`,
  });
  await getDb()
    .update(clusters)
    .set({ representativeArticleId: a.id })
    .where(eq(clusters.id, c.id));
  return c;
}

/** Three AI stories (only two may be picked) and one each in three other categories. */
async function sixStories() {
  return {
    ai1: await story('OpenAI launches Dots, an agent that books travel', 95, 'AI & LLMs'),
    ai2: await story('Gemini 4 Live adds live translation for 70 languages', 90, 'AI & LLMs'),
    ai3: await story('Anthropic shows inference on encrypted prompts', 85, 'AI & LLMs'),
    sec: await story('Hospital chain reports a data breach affecting 3 million', 80, 'Security'),
    cloud: await story('AWS cuts Graviton instance prices in Mumbai', 70, 'Cloud & AWS'),
    big: await story('Apple opens its first store in Pune', 60, 'Big Tech'),
  };
}

/** The mock rubric, with a hook named after the story; records the batch size of each call. */
function scriptRubric(override: (title: string) => Record<string, unknown> = () => ({})) {
  const batches: number[] = [];
  setMockResponder('share', (req) => {
    const items = itemsFromPrompt(req);
    batches.push(items.length);
    return items.map((item) => ({
      id: String(item.id),
      novelty: 7,
      impact: 6,
      talkability: 7,
      relevance: 8,
      hook: `${String(item.title).split(' ')[0]} hook for the group`,
      skip_reason: null,
      ...override(String(item.title)),
    }));
  });
  return batches;
}

const ids = (r: { picks: Array<{ id: string }> }) => r.picks.map((p) => p.id);

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
  resetLLMProviders();
  setLLMProvidersForTesting({ llm: createMockProvider() });
  source = await addSource({ slug: 'techcrunch', name: 'TechCrunch' });
});
afterEach(() => {
  setMockResponder('share', null);
});
afterAll(async () => {
  resetLLMProviders();
  await closeDb();
});

describe('runSharePicker', () => {
  it('scores the candidates in one LLM call and saves a Top 5 snapshot', async () => {
    const s = await sixStories();
    const batches = scriptRubric();
    const r = await runSharePicker({ now: NOW, pregenerate: false });

    expect(batches).toEqual([6]);
    expect(r).toMatchObject({
      candidates: 6,
      scored: 6,
      llm: true,
      previousSnapshotAt: null,
      snapshotAt: NOW.toISOString(),
      excluded: [],
    });
    // At most two per category: the third AI story stays out.
    expect(ids(r)).toEqual([s.ai1.id, s.ai2.id, s.sec.id, s.cloud.id, s.big.id]);
    expect(r.picks[0]).toMatchObject({ rank: 1, hook: 'OpenAI hook for the group' });
    expect(r.picks[0]!.score).toBeCloseTo(scoreOf(95), 3);

    const rows = await getDb().select().from(topPicks).orderBy(topPicks.rank);
    expect(rows.map((p) => [p.rank, p.clusterId])).toEqual(r.picks.map((p) => [p.rank, p.id]));
    expect(rows[0]).toMatchObject({
      snapshotAt: NOW,
      hook: 'OpenAI hook for the group',
      rubric: { novelty: 7, impact: 6, talkability: 7, relevance: 8, skipReason: null, llm: true },
    });
    const [ai3] = await getDb().select().from(clusters).where(eq(clusters.id, s.ai3.id));
    expect(ai3).toMatchObject({
      shareHook: 'Anthropic hook for the group',
      llmScoredAt: NOW,
    });
    expect(ai3!.shareScore).toBeCloseTo(scoreOf(85), 6);
  });

  it('drops what the LLM flags, what was shared, and what repeats a recent share', async () => {
    const s = await sixStories();
    const shared = await story(
      'Jensen Huang testifies before Congress on chip exports',
      99,
      'Big Tech',
      {
        firstSeenAt: at(-30),
        centroid: unitVector({ 0: 1 }),
      },
    );
    await recordShare({
      clusterId: shared.id,
      deviceId: null,
      nickname: 'Riya',
      channel: 'whatsapp',
      now: at(-20),
    });
    const nearVector = await story(
      'Senators press Nvidia on sales to China',
      98,
      'Policy & Regulation',
      {
        centroid: unitVector({ 0: 1, 1: 0.1 }), // cosine ≈ 0.995 with the shared story
      },
    );
    const nearTitle = await story(
      'Jensen Huang testifies before Congress on chip exports again',
      97,
      'Gadgets & Hardware',
    );
    scriptRubric((title) =>
      title.includes('Pune') ? { skip_reason: 'retail news, not tech' } : {},
    );

    const r = await runSharePicker({ now: NOW, pregenerate: false });
    expect(r.candidates).toBe(8); // the shared story itself is not a candidate (7-day cooldown)
    expect(r.excluded).toHaveLength(3);
    expect(r.excluded).toEqual(
      expect.arrayContaining([
        { id: nearVector.id, reason: 'similar_to_shared' },
        { id: nearTitle.id, reason: 'similar_to_shared' },
        { id: s.big.id, reason: 'llm_skip' },
      ]),
    );
    expect(ids(r)).toEqual([s.ai1.id, s.ai2.id, s.sec.id, s.cloud.id]);
  });

  it('keeps the previous picks unless a newcomer beats one by 10 %', async () => {
    const s = await sixStories();
    scriptRubric();
    const first = await runSharePicker({ now: NOW, pregenerate: false });

    // Slightly better than the weakest pick (60): no churn.
    await story('Zoho launches an AI coding assistant', 65, 'India Tech', {
      firstSeenAt: at(0.5),
      lastUpdatedAt: at(0.5),
    });
    const second = await runSharePicker({ now: at(1), pregenerate: false });
    expect(second.previousSnapshotAt).toBe(NOW.toISOString());
    expect(ids(second)).toEqual(ids(first));

    // Clearly better: it takes the weakest pick's place.
    const strong = await story(
      'Flipkart open-sources its payments stack',
      90,
      'Startups & Funding',
      {
        firstSeenAt: at(1.5),
        lastUpdatedAt: at(1.5),
      },
    );
    const third = await runSharePicker({ now: at(2), pregenerate: false });
    expect(ids(third)).toContain(strong.id);
    expect(ids(third)).not.toContain(s.big.id);
    expect(await getDb().select().from(topPicks)).toHaveLength(15);
  });

  it('keeps a story shared today in today’s list', async () => {
    const s = await sixStories();
    scriptRubric();
    await runSharePicker({ now: NOW, pregenerate: false });
    await recordShare({
      clusterId: s.big.id,
      deviceId: null,
      nickname: 'Riya',
      channel: 'whatsapp',
      now: at(0.25),
    });
    const strong = await story(
      'Flipkart open-sources its payments stack',
      90,
      'Startups & Funding',
      {
        firstSeenAt: at(0.5),
        lastUpdatedAt: at(0.5),
      },
    );

    const r = await runSharePicker({ now: at(1), pregenerate: false });
    // The shared story is weakest and no longer a candidate, but it stays (as done)…
    expect(ids(r)).toContain(s.big.id);
    // …so the newcomer replaces the next weakest.
    expect(ids(r)).toContain(strong.id);
    expect(ids(r)).not.toContain(s.cloud.id);
  });

  it('picks on the hot percentile alone, keeping earlier hooks, when the LLM is down', async () => {
    const s = await sixStories();
    scriptRubric();
    await runSharePicker({ now: NOW, pregenerate: false });
    setLLMProvidersForTesting({ llm: null });

    const r = await runSharePicker({ now: at(1) });
    expect(r).toMatchObject({ llm: false, llmUnavailable: 'no_provider', scored: 0 });
    expect(ids(r)).toEqual([s.ai1.id, s.ai2.id, s.sec.id, s.cloud.id, s.big.id]);
    expect(r.picks[0]!.score).toBeCloseTo(0.95, 6);
    expect(r.picks[0]!.hook).toBe('OpenAI hook for the group');
    expect(r.summaries).toMatchObject({ generated: 0, stoppedReason: 'no_provider' });
    const rows = await getDb()
      .select()
      .from(topPicks)
      .where(eq(topPicks.snapshotAt, at(1)));
    expect(rows).toHaveLength(5);
    expect(rows.every((p) => p.rubric === null)).toBe(true);
  });

  it('pre-generates TL;DR + WhatsApp blurb for the picks and TL;DR for the hottest', async () => {
    const s = await sixStories();
    scriptRubric((title) => (title.startsWith('OpenAI') ? { hook: '' } : {}));
    const r = await runSharePicker({ now: NOW });
    expect(r.summaries).toEqual({ generated: 11, cached: 0, failed: 0 });

    const rows = await getDb().select({ mode: summaries.mode }).from(summaries);
    expect(rows.filter((x) => x.mode === 'tldr')).toHaveLength(6);
    expect(rows.filter((x) => x.mode === 'whatsapp')).toHaveLength(5);

    // The share button gets the hook and two TL;DR bullets, skipping lines that only repeat
    // the headline (the mock's first bullet and blurb line are the title itself).
    const [dots, gemini] = await cardsById([s.ai1.id, s.ai2.id]);
    const bullets = ['Mock bullet two for tests.', 'Mock bullet three for tests.'];
    expect(gemini!.share).toEqual({ hook: 'Gemini hook for the group', bullets });
    // No hook from the picker: the WhatsApp blurb stands in.
    expect(dots!.share).toEqual({ hook: 'A mock blurb line for tests.', bullets });
  });

  it('drops hooks that only rephrase the headline', async () => {
    const s = await sixStories();
    scriptRubric((title) =>
      title.startsWith('Gemini') ? { hook: 'Gemini 4 Live now translates 70 languages live' } : {},
    );
    const r = await runSharePicker({ now: NOW, pregenerate: false });
    expect(r.picks.find((p) => p.id === s.ai2.id)).toMatchObject({ hook: null });
    expect(r.picks.find((p) => p.id === s.ai1.id)).toMatchObject({
      hook: 'OpenAI hook for the group',
    });
  });

  it('does nothing without candidates', async () => {
    await story('An old story', 90, 'AI & LLMs', { firstSeenAt: at(-60), lastUpdatedAt: at(-50) });
    const r = await runSharePicker({ now: NOW });
    expect(r).toMatchObject({ candidates: 0, picks: [], snapshotAt: null });
    expect(await getDb().select().from(topPicks)).toHaveLength(0);
  });
});
