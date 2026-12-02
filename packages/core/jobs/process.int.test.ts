import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExtractModule from '../pipeline/extract';
import { closeDb, getDb } from '../db/client';
import { articles, clusters } from '../db/schema';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { createMockEmbedder } from '../llm/mock';
import { extractArticle, type ExtractResult } from '../pipeline/extract';
import { clearSettingsCache } from '../settings';
import { resetDb } from '../test/db';
import { addArticle, addSource } from '../test/fixtures';
import { processAll, processArticles } from './process';

// Extraction does HTTP; the pipeline around it is what's under test here.
vi.mock('../pipeline/extract', async (importOriginal) => ({
  ...(await importOriginal<typeof ExtractModule>()),
  extractArticle: vi.fn(),
}));

const NOW = new Date('2026-12-03T06:00:00Z');
const page = (o: Partial<ExtractResult>): ExtractResult => ({
  status: 'ok',
  text: null,
  excerpt: null,
  imageUrl: null,
  lang: null,
  ...o,
});
const PAGES: Record<string, ExtractResult> = {
  // No Readability excerpt: the article's excerpt comes from the text.
  'https://a.com/rubin': page({
    text: 'Rubin GPUs ship next year.',
    imageUrl: 'https://a.com/rubin.jpg',
    lang: 'en',
  }),
  'https://b.com/rubin': page({
    text: 'Rubin GPUs ship next year. Full story text.',
    excerpt: 'Rubin GPUs ship next year.',
  }),
  'https://c.com/cricket': page({ status: 'blocked', reason: 'HTTP 403' }),
};

async function threeArticles() {
  const src = await addSource({ slug: 'wire' });
  const a = await addArticle(src, {
    url: 'https://a.com/rubin',
    outletDomain: 'a.com',
    title: 'Nvidia unveils Rubin chips at GTC',
  });
  const b = await addArticle(src, {
    url: 'https://b.com/rubin',
    outletDomain: 'b.com',
    title: 'Nvidia unveils its Rubin chips at GTC keynote',
  });
  const c = await addArticle(src, {
    url: 'https://c.com/cricket',
    outletDomain: 'c.com',
    title: 'Cricket league signs a streaming deal',
  });
  return { a, b, c };
}

const articleById = async (id: number) =>
  (await getDb().select().from(articles).where(eq(articles.id, id)))[0]!;

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
  resetLLMProviders();
  setLLMProvidersForTesting({ embedder: createMockEmbedder(768) });
  vi.mocked(extractArticle).mockReset();
  vi.mocked(extractArticle).mockImplementation(
    async (url) => PAGES[url] ?? page({ status: 'failed', reason: 'unknown url' }),
  );
});
afterAll(async () => {
  resetLLMProviders();
  await closeDb();
});

describe('processArticles', () => {
  it('extracts, embeds and clusters new articles once', async () => {
    const { a, b, c } = await threeArticles();
    expect(await processArticles({ now: NOW })).toEqual({
      articles: 3,
      extracted: { ok: 2, blocked: 1 },
      embedded: 3,
      created: 2,
      joined: 1,
      failed: 0,
    });

    const ra = await articleById(a.id);
    expect(ra).toMatchObject({
      contentStatus: 'ok',
      excerpt: 'Rubin GPUs ship next year.',
      imageUrl: 'https://a.com/rubin.jpg',
      lang: 'en',
      processedAt: NOW,
    });
    expect(ra.contentHash).toMatch(/^[0-9a-f]{40}$/);
    expect(ra.embedding).toHaveLength(768);
    const rb = await articleById(b.id);
    expect(rb.clusterId).toBe(ra.clusterId);
    const rc = await articleById(c.id);
    expect(rc).toMatchObject({ contentStatus: 'blocked', contentText: null, processedAt: NOW });
    expect(rc.clusterId).not.toBe(ra.clusterId);
    expect(await getDb().select().from(clusters)).toHaveLength(2);

    // Nothing left to do on the next run.
    expect((await processArticles({ now: NOW })).articles).toBe(0);
    expect(extractArticle).toHaveBeenCalledTimes(3);
  });

  it('clusters lexically when embeddings are unavailable', async () => {
    setLLMProvidersForTesting({ embedder: null });
    const { a, b } = await threeArticles();
    expect(await processArticles({ now: NOW })).toMatchObject({
      embedded: 0,
      embedSkipped: 'no_provider',
      created: 2,
      joined: 1,
    });
    expect((await articleById(a.id)).embedding).toBeNull();
    expect((await articleById(b.id)).clusterId).toBe((await articleById(a.id)).clusterId);
  });

  it('processAll works through several batches', async () => {
    await threeArticles();
    expect(await processAll({ now: NOW, batch: 2 })).toMatchObject({
      articles: 3,
      created: 2,
      joined: 1,
    });
  });
});
