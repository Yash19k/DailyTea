import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { clusters, summaries } from '../db/schema';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { createMockProvider, setMockResponder } from '../llm/mock';
import { ProviderError, type ProviderRequest } from '../llm/types';
import { clearSettingsCache, setSetting } from '../settings';
import { resetDb } from '../test/db';
import { addArticle, addCluster, addSource } from '../test/fixtures';
import type * as ConcurrencyModule from '../util/concurrency';
import { NotFoundError } from '../util/errors';
import { cachedSummaries, ensureSummary, pregenerateSummaries } from './service';

// Retry backoff uses real timers in production; skip the waits here.
vi.mock('../util/concurrency', async (importOriginal) => ({
  ...(await importOriginal<typeof ConcurrencyModule>()),
  sleep: vi.fn(async () => undefined),
}));

const NOW = new Date('2026-12-03T06:00:00Z');
const TEXT =
  'OpenAI on Wednesday launched Dots, an agent that books flights and hotels. It is free in the US first. A paid tier follows next year for everyone else.';

async function story(title = 'OpenAI launches Dots, an agent that books travel', withText = true) {
  const source = await addSource({ slug: `tc-${randomUUID().slice(0, 8)}`, name: 'TechCrunch' });
  const cluster = await addCluster({ title });
  const article = await addArticle(source, {
    title,
    clusterId: cluster.id,
    outlet: 'TechCrunch',
    excerpt: 'OpenAI launched Dots, a travel agent for everyone.',
    ...(withText ? { contentText: TEXT, contentStatus: 'ok' as const } : {}),
  });
  await getDb()
    .update(clusters)
    .set({ representativeArticleId: article.id })
    .where(eq(clusters.id, cluster.id));
  return cluster;
}

/** Records the summary prompts sent to the mock provider; `reply` scripts its answers. */
function recordPrompts(reply?: (req: ProviderRequest) => unknown) {
  if (reply) setMockResponder('summary', reply);
  const base = createMockProvider();
  const prompts: string[] = [];
  setLLMProvidersForTesting({
    llm: {
      ...base,
      generate: async (req) => {
        if (req.feature === 'summary') prompts.push(req.messages.at(-1)?.text ?? '');
        return base.generate(req);
      },
    },
  });
  return prompts;
}

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
  resetLLMProviders();
  setLLMProvidersForTesting({ llm: createMockProvider() });
});
afterEach(() => {
  setMockResponder('summary', null);
});
afterAll(async () => {
  resetLLMProviders();
  await closeDb();
});

describe('ensureSummary', () => {
  it('generates once with the smart model, then serves the cache', async () => {
    const c = await story();
    const prompts = recordPrompts(() => ({
      bullets: ['One.', 'Two.', 'Three.'],
      bottom_line: 'Bottom line: it matters.',
    }));
    const beforeGenerate = vi.fn(async () => undefined);

    const first = await ensureSummary(c.id, 'tldr', { now: NOW, beforeGenerate });
    expect(first).toEqual({
      generated: true,
      view: {
        kind: 'ai',
        mode: 'tldr',
        basis: 'articles',
        model: 'mock-smart',
        createdAt: NOW.toISOString(),
        content: { bullets: ['One.', 'Two.', 'Three.'], bottomLine: 'it matters.' },
      },
    });
    expect(prompts[0]).toContain(TEXT);

    const second = await ensureSummary(c.id, 'tldr', { now: NOW, beforeGenerate });
    expect(second).toEqual({ generated: false, view: first.view });
    expect(prompts).toHaveLength(1);
    expect(beforeGenerate).toHaveBeenCalledTimes(1); // the rate limit only counts LLM calls
  });

  it('shares one generation between concurrent requests', async () => {
    const c = await story();
    const prompts = recordPrompts();
    const [a, b] = await Promise.all([
      ensureSummary(c.id, 'why', { now: NOW }),
      ensureSummary(c.id, 'why', { now: NOW }),
    ]);
    expect(a.view).toEqual(b.view);
    expect(prompts).toHaveLength(1);
  });

  it('regenerates after the story’s content version changes', async () => {
    const c = await story();
    const prompts = recordPrompts();
    await ensureSummary(c.id, 'simple', { now: NOW });
    await getDb().update(clusters).set({ contentVersion: 2 }).where(eq(clusters.id, c.id));
    expect((await ensureSummary(c.id, 'simple', { now: NOW })).generated).toBe(true);
    expect(prompts).toHaveLength(2);
    expect(await cachedSummaries(c.id, 1)).toHaveLength(1);
    expect(await cachedSummaries(c.id, 2)).toHaveLength(1);
  });

  it('falls back to the quick excerpt without an LLM and stores nothing', async () => {
    const c = await story();
    setLLMProvidersForTesting({ llm: null });
    const beforeGenerate = vi.fn(async () => undefined);
    expect(await ensureSummary(c.id, 'tldr', { now: NOW, beforeGenerate })).toEqual({
      generated: false,
      failure: 'no_provider',
      view: { kind: 'excerpt', mode: 'tldr', text: TEXT },
    });
    expect(beforeGenerate).not.toHaveBeenCalled();
    expect(await getDb().select().from(summaries)).toHaveLength(0);
  });

  it('uses the fast model while the smart one is overloaded', async () => {
    const c = await story();
    const base = createMockProvider();
    const models: string[] = [];
    setLLMProvidersForTesting({
      llm: {
        ...base,
        model: (tier) => `x-${tier}`,
        generate: async (req) => {
          models.push(req.model);
          if (req.model === 'x-smart') throw new ProviderError('high demand', 'server', 503);
          return base.generate(req);
        },
      },
    });
    const res = await ensureSummary(c.id, 'tldr', { now: NOW });
    expect(res).toMatchObject({ generated: true, view: { kind: 'ai', model: 'x-fast' } });
    expect(models).toEqual(['x-smart', 'x-smart', 'x-smart', 'x-fast']);
    // The smart model now cools down: the next summary goes straight to the fast one.
    models.length = 0;
    await ensureSummary(c.id, 'why', { now: NOW });
    expect(models).toEqual(['x-fast']);
  });

  it('falls back when the replies never match the schema', async () => {
    const c = await story();
    recordPrompts(() => ({ nope: true }));
    const res = await ensureSummary(c.id, 'tldr', { now: NOW });
    expect(res).toMatchObject({
      generated: false,
      failure: 'invalid_output',
      view: { kind: 'excerpt' },
    });
    expect(await getDb().select().from(summaries)).toHaveLength(0);
  });

  it('summarizes from headlines and excerpts when no article text was read', async () => {
    const c = await story('Hospital chain reports a data breach', false);
    const prompts = recordPrompts();
    const res = await ensureSummary(c.id, 'whatsapp', { now: NOW });
    expect(res.view).toMatchObject({ kind: 'ai', basis: 'headline' });
    expect(prompts[0]).toContain('Only the headlines and feed excerpts are available');
    expect(prompts[0]).toContain('OpenAI launched Dots, a travel agent for everyone.');
  });

  it('keeps only terms that appear in the story', async () => {
    const c = await story();
    recordPrompts(() => ({
      terms: [
        { term: 'paid tier', definition: 'A version you pay for.' },
        { term: 'blockchain', definition: 'Not in this story.' },
      ],
    }));
    const res = await ensureSummary(c.id, 'terms', { now: NOW });
    expect(res.view).toMatchObject({
      kind: 'ai',
      content: { terms: [{ term: 'paid tier', definition: 'A version you pay for.' }] },
    });
  });

  it('reports unknown stories', async () => {
    await expect(ensureSummary(randomUUID(), 'tldr')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('pregenerateSummaries', () => {
  it('generates each (story, mode) once and reuses the cache on the next run', async () => {
    const a = await story();
    const b = await story('Amazon releases Ergo, its first open-weight model');
    const plan = [
      { clusterId: a.id, modes: ['tldr', 'whatsapp'] as const },
      { clusterId: a.id, modes: ['tldr'] as const },
      { clusterId: b.id, modes: ['tldr'] as const },
      { clusterId: randomUUID(), modes: ['tldr'] as const }, // merged away meanwhile
    ];
    expect(await pregenerateSummaries(plan, { now: NOW })).toEqual({
      generated: 3,
      cached: 0,
      failed: 0,
    });
    expect(await pregenerateSummaries(plan, { now: NOW })).toEqual({
      generated: 0,
      cached: 3,
      failed: 0,
    });
  });

  it('stops at the daily summary cap', async () => {
    const a = await story();
    const b = await story('Amazon releases Ergo, its first open-weight model');
    await setSetting('llm_caps', { summary: 1 });
    expect(
      await pregenerateSummaries(
        [
          { clusterId: a.id, modes: ['tldr'] },
          { clusterId: b.id, modes: ['tldr', 'whatsapp'] },
        ],
        { now: NOW },
      ),
    ).toEqual({ generated: 1, cached: 0, failed: 1, stoppedReason: 'cap_reached' });
  });
});
