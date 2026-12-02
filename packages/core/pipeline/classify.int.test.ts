import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { clusters } from '../db/schema';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { createMockProvider, itemsFromPrompt, setMockResponder } from '../llm/mock';
import { clearSettingsCache, setSetting } from '../settings';
import { resetDb } from '../test/db';
import { addArticle, addSource } from '../test/fixtures';
import { classifyPending, MAX_CLASSIFY_ATTEMPTS } from './classify';
import { clusterArticle } from './cluster';

const NOW = new Date('2026-12-03T06:00:00Z');
const T = { high: 0.86, low: 0.78 };

const clusterOf = async (id: string) =>
  (await getDb().select().from(clusters).where(eq(clusters.id, id)))[0]!;

async function twoClusters() {
  const src = await addSource({ slug: 'wire', name: 'Wire News', defaultCategory: 'AI & LLMs' });
  const a = await addArticle(src, {
    title: 'Nvidia unveils Rubin chips at GTC',
    excerpt: 'The new GPUs ship next year.',
    outletDomain: 'a.com',
  });
  const b = await addArticle(src, {
    title: 'Cricket league signs a streaming deal',
    outletDomain: 'b.com',
  });
  const nvidia = (await clusterArticle(a.id, { now: NOW, thresholds: T })).clusterId;
  const cricket = (await clusterArticle(b.id, { now: NOW, thresholds: T })).clusterId;
  return { nvidia, cricket };
}

const reply =
  (over: Record<string, unknown> = {}) =>
  (item: Record<string, unknown>) => ({
    id: item.id,
    category: 'AI & LLMs',
    tags: [],
    entities: [],
    is_tech_relevant: true,
    is_promotional: false,
    low_signal: false,
    ...over,
  });

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
  resetLLMProviders();
  setLLMProvidersForTesting({ llm: createMockProvider() });
});
afterEach(() => setMockResponder('classify', null));
afterAll(async () => {
  resetLLMProviders();
  await closeDb();
});

describe('classifyPending', () => {
  it('labels clusters from the model reply', async () => {
    const ids = await twoClusters();
    let prompt = '';
    setMockResponder('classify', (req) => {
      prompt = req.messages[0]!.text;
      return itemsFromPrompt(req).map((item) =>
        String(item.title).includes('Nvidia')
          ? reply({
              category: 'Gadgets & Hardware',
              tags: ['Product Launch', 'product launch', 'gpu', 'chips', 'extra'],
              entities: ['NVIDIA', 'nvidia', 'Rubin', 'Jensen Huang'],
            })(item)
          : reply({ category: 'Big Tech', is_tech_relevant: false, low_signal: true })(item),
      );
    });

    expect(await classifyPending({ now: NOW })).toMatchObject({
      batches: 1,
      classified: 2,
      deferred: 0,
      hidden: 1,
    });
    expect(prompt).toContain('Wire News'); // outlet names
    expect(prompt).toContain('The new GPUs ship next year.'); // representative excerpt

    const nvidia = await clusterOf(ids.nvidia);
    expect(nvidia).toMatchObject({
      category: 'Gadgets & Hardware',
      tags: ['product launch', 'gpu', 'chips'],
      entities: ['Nvidia', 'Rubin', 'Jensen Huang'],
      isTechRelevant: true,
      lowSignal: false,
      classifiedAt: NOW,
    });
    expect(nvidia.searchText).toContain('Jensen Huang');
    expect(await clusterOf(ids.cricket)).toMatchObject({
      category: 'Big Tech',
      isTechRelevant: false,
      lowSignal: true,
    });
    // Classified clusters are not sent again.
    expect((await classifyPending({ now: NOW })).batches).toBe(0);
  });

  it(`defers a batch after invalid replies, at most ${MAX_CLASSIFY_ATTEMPTS} times`, async () => {
    const ids = await twoClusters();
    setMockResponder('classify', () => 'this is not JSON');
    for (let attempt = 1; attempt <= MAX_CLASSIFY_ATTEMPTS; attempt++) {
      expect(await classifyPending({ now: NOW })).toMatchObject({
        batches: 1,
        classified: 0,
        deferred: 2,
      });
      expect((await clusterOf(ids.nvidia)).classifyAttempts).toBe(attempt);
    }
    // Then the cluster keeps its source default and heuristic entities.
    expect((await classifyPending({ now: NOW })).batches).toBe(0);
    expect(await clusterOf(ids.nvidia)).toMatchObject({
      category: 'AI & LLMs',
      entities: ['Nvidia', 'Rubin'],
      classifiedAt: null,
    });
  });

  it('defers clusters missing from the reply', async () => {
    await twoClusters();
    setMockResponder('classify', (req) => itemsFromPrompt(req).slice(0, 1).map(reply()));
    expect(await classifyPending({ now: NOW })).toMatchObject({ classified: 1, deferred: 1 });
  });

  it('stops without deferring when the daily cap is reached', async () => {
    await twoClusters();
    await setSetting('llm_caps', { classify: 0 });
    expect(await classifyPending({ now: NOW })).toMatchObject({
      classified: 0,
      deferred: 0,
      stoppedReason: 'cap_reached',
    });
  });

  it('is a no-op without an LLM provider', async () => {
    await twoClusters();
    setLLMProvidersForTesting({ llm: null });
    expect(await classifyPending({ now: NOW })).toMatchObject({
      batches: 0,
      skipped: 'no LLM provider configured',
    });
  });
});
