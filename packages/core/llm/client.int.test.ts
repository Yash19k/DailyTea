import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ConcurrencyModule from '../util/concurrency';
import { z } from 'zod';
import { closeDb, getDb } from '../db/client';
import { llmUsage } from '../db/schema';
import { clearSettingsCache, setSetting } from '../settings';
import { resetDb } from '../test/db';
import { sleep } from '../util/concurrency';
import { LLMUnavailableError } from '../util/errors';
import {
  embedTexts,
  generateJson,
  generateText,
  llmStatus,
  resetLLMProviders,
  setLLMProvidersForTesting,
} from './client';
import { createMockEmbedder, createMockProvider, setMockResponder } from './mock';
import {
  ProviderError,
  type EmbeddingProvider,
  type LLMProvider,
  type ProviderRequest,
} from './types';

// Backoff sleeps are real timers in production; skip them here.
vi.mock('../util/concurrency', async (importOriginal) => ({
  ...(await importOriginal<typeof ConcurrencyModule>()),
  sleep: vi.fn(async () => undefined),
}));

const NOW = new Date('2026-12-03T06:00:00Z'); // IST date 2026-12-03
const Answer = z.object({ answer: z.string() });

/** A provider that replays a script of replies and errors (the last step repeats). */
function scripted(steps: Array<string | ProviderError>) {
  const requests: ProviderRequest[] = [];
  const provider: LLMProvider = {
    name: 'mock',
    model: (tier) => `scripted-${tier}`,
    thinking: () => undefined,
    async generate(req) {
      requests.push(req);
      const step = steps[Math.min(requests.length - 1, steps.length - 1)]!;
      if (step instanceof ProviderError) throw step;
      return { text: step, inputTokens: 10, outputTokens: 5 };
    },
  };
  return { provider, requests };
}

const usageRows = () => getDb().select().from(llmUsage);

async function rejection(p: Promise<unknown>): Promise<LLMUnavailableError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LLMUnavailableError);
  return err as LLMUnavailableError;
}

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
  resetLLMProviders();
  setLLMProvidersForTesting({ llm: createMockProvider(), embedder: createMockEmbedder(768) });
});
afterEach(() => {
  setMockResponder('summary', null);
  vi.clearAllMocks();
});
afterAll(async () => {
  resetLLMProviders();
  await closeDb();
});

describe('generateJson', () => {
  it('returns zod-validated data and records usage for the IST day', async () => {
    setMockResponder('summary', () => ({ answer: 'hi' }));
    const res = await generateJson({ feature: 'summary', prompt: 'q', schema: Answer, now: NOW });
    expect(res).toEqual({ data: { answer: 'hi' }, provider: 'mock', model: 'mock-fast' });
    const [row] = await usageRows();
    expect(row).toMatchObject({ date: '2026-12-03', feature: 'summary', calls: 1, failures: 0 });
  });

  it('sends the JSON schema and retries once with a corrective message', async () => {
    const { provider, requests } = scripted(['not json at all', '{"answer":"fixed"}']);
    setLLMProvidersForTesting({ llm: provider });
    const res = await generateJson({ feature: 'summary', prompt: 'q', schema: Answer, now: NOW });
    expect(res.data).toEqual({ answer: 'fixed' });
    expect(requests).toHaveLength(2);
    expect(requests[0]!.jsonSchema).toMatchObject({ type: 'object' });
    expect(requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(requests[1]!.messages[2]!.text).toContain('did not match the required JSON schema');
    const [row] = await usageRows();
    expect(row).toMatchObject({ calls: 2, failures: 1 });
  });

  it('gives up with invalid_output after two bad replies', async () => {
    setLLMProvidersForTesting({ llm: scripted(['nope', '{"wrong": 1}']).provider });
    const err = await rejection(
      generateJson({ feature: 'summary', prompt: 'q', schema: Answer, now: NOW }),
    );
    expect(err.reason).toBe('invalid_output');
  });
});

describe('generateText', () => {
  it('fails with no_provider when no LLM is configured', async () => {
    setLLMProvidersForTesting({ llm: null });
    expect((await rejection(generateText({ feature: 'chat', prompt: 'hi' }))).reason).toBe(
      'no_provider',
    );
  });

  it('enforces per-feature caps from settings', async () => {
    await setSetting('llm_caps', { quiz: 1 });
    expect((await generateText({ feature: 'quiz', prompt: 'q', now: NOW })).data).toBe(
      'Mock response.',
    );
    const err = await rejection(generateText({ feature: 'quiz', prompt: 'q', now: NOW }));
    expect(err.reason).toBe('cap_reached');
    // Other features are unaffected.
    await expect(generateText({ feature: 'chat', prompt: 'q', now: NOW })).resolves.toBeTruthy();
  });

  it('retries transient errors with backoff', async () => {
    const { provider, requests } = scripted([new ProviderError('overloaded', 'server', 503), 'ok']);
    setLLMProvidersForTesting({ llm: provider });
    expect((await generateText({ feature: 'chat', prompt: 'q', now: NOW })).data).toBe('ok');
    expect(requests).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('stops after three tries on rate limits and then cools down', async () => {
    const { provider, requests } = scripted([new ProviderError('slow down', 'rate_limit', 429)]);
    setLLMProvidersForTesting({ llm: provider });
    expect((await rejection(generateText({ feature: 'chat', prompt: 'q', now: NOW }))).reason).toBe(
      'quota',
    );
    expect(requests).toHaveLength(3);
    expect(llmStatus().coolingDownUntil).not.toBeNull();
    // While cooling down, calls fail fast without reaching the provider.
    expect((await rejection(generateText({ feature: 'chat', prompt: 'q', now: NOW }))).reason).toBe(
      'quota',
    );
    expect(requests).toHaveLength(3);
    const [row] = await usageRows();
    expect(row).toMatchObject({ calls: 3, failures: 3 });
  });

  it('skips an overloaded model for a while once its retries run out', async () => {
    const models: string[] = [];
    setLLMProvidersForTesting({
      llm: {
        name: 'mock',
        model: (tier) => `scripted-${tier}`,
        thinking: () => undefined,
        async generate(req) {
          models.push(req.model);
          if (req.model === 'scripted-smart') throw new ProviderError('high demand', 'server', 503);
          return { text: 'ok', inputTokens: 1, outputTokens: 1 };
        },
      },
    });
    const smart = () => generateText({ feature: 'chat', tier: 'smart', prompt: 'q', now: NOW });
    expect((await rejection(smart())).reason).toBe('error');
    expect(models).toEqual(['scripted-smart', 'scripted-smart', 'scripted-smart']);
    // The next call fails at once instead of waiting through three more 503s…
    await rejection(smart());
    expect(models).toHaveLength(3);
    // …while the provider's other model still answers.
    const fast = await generateText({ feature: 'chat', tier: 'fast', prompt: 'q', now: NOW });
    expect(fast).toMatchObject({ data: 'ok', model: 'scripted-fast' });
  });

  it('doubles the pause while the model stays overloaded, and forgets it once it answers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let overloaded = true;
      const { provider, requests } = scripted(['ok']);
      setLLMProvidersForTesting({
        llm: {
          ...provider,
          generate: async (req) => {
            if (!overloaded) return provider.generate(req);
            requests.push(req);
            throw new ProviderError('high demand', 'server', 503);
          },
        },
      });
      const MIN = 60_000;
      /** Provider requests made by one call, `afterMs` from the previous one. */
      const triesAfter = async (afterMs: number) => {
        vi.setSystemTime(Date.now() + afterMs);
        const before = requests.length;
        await generateText({ feature: 'chat', prompt: 'q', now: NOW }).catch(() => undefined);
        return requests.length - before;
      };
      expect(await triesAfter(0)).toBe(3); // overloaded: 2 min pause
      expect(await triesAfter(2 * MIN + 1_000)).toBe(3); // still: 4 min
      expect(await triesAfter(2 * MIN + 1_000)).toBe(0);
      expect(await triesAfter(2 * MIN)).toBe(3); // still: 8 min
      expect(await triesAfter(4 * MIN)).toBe(0);
      overloaded = false;
      expect(await triesAfter(4 * MIN + 1_000)).toBe(1); // answers again
      overloaded = true;
      expect(await triesAfter(0)).toBe(3); // back to a 2 min pause
      expect(await triesAfter(2 * MIN + 1_000)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits as long as the provider asks before retrying a per-minute limit', async () => {
    const { provider, requests } = scripted([
      new ProviderError('per-minute limit', 'rate_limit', 429, 10_000),
      'ok',
    ]);
    setLLMProvidersForTesting({ llm: provider });
    expect((await generateText({ feature: 'chat', prompt: 'q', now: NOW })).data).toBe('ok');
    expect(requests).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(10_250);
  });

  it('cools down only the rate-limited model', async () => {
    const limited: EmbeddingProvider = {
      ...createMockEmbedder(768),
      embed: async () => {
        throw new ProviderError('per-minute limit', 'rate_limit', 429, 10_000);
      },
    };
    setLLMProvidersForTesting({ embedder: limited });
    expect(await embedTexts(['x'], { now: NOW })).toMatchObject({ reason: 'quota' });
    expect(llmStatus().coolingDownUntil).not.toBeNull();
    // Generation runs on another model of the same provider and is unaffected.
    expect((await generateText({ feature: 'chat', prompt: 'q', now: NOW })).data).toBe(
      'Mock response.',
    );
  });

  it('does not retry quota or bad-request errors', async () => {
    const quota = scripted([new ProviderError('out of credits', 'quota', 402)]);
    setLLMProvidersForTesting({ llm: quota.provider });
    expect((await rejection(generateText({ feature: 'chat', prompt: 'q', now: NOW }))).reason).toBe(
      'quota',
    );
    expect(quota.requests).toHaveLength(1);

    resetLLMProviders();
    const bad = scripted([new ProviderError('unsupported field', 'bad_request', 400)]);
    setLLMProvidersForTesting({ llm: bad.provider });
    expect((await rejection(generateText({ feature: 'chat', prompt: 'q', now: NOW }))).reason).toBe(
      'error',
    );
    expect(bad.requests).toHaveLength(1);
  });
});

describe('embedTexts', () => {
  it('returns one unit vector per text, batching by maxBatch', async () => {
    const base = createMockEmbedder(768);
    const embed = vi.fn(base.embed);
    setLLMProvidersForTesting({ embedder: { ...base, maxBatch: 2, embed } });
    const res = await embedTexts(['a story', 'another story', 'third', 'fourth', 'fifth'], {
      now: NOW,
    });
    expect(embed).toHaveBeenCalledTimes(3);
    expect(res.reason).toBeUndefined();
    expect(res.vectors).toHaveLength(5);
    for (const v of res.vectors) {
      expect(v).toHaveLength(768);
      expect(Math.hypot(...v!)).toBeCloseTo(1, 6);
    }
    const [row] = await usageRows();
    expect(row).toMatchObject({ feature: 'embed', calls: 3 });
  });

  it('paces batches to the per-minute limit', async () => {
    const base = createMockEmbedder(768);
    setLLMProvidersForTesting({ embedder: { ...base, maxBatch: 2, maxPerMinute: 3 } });
    const res = await embedTexts(['a', 'b', 'c', 'd', 'e'], { now: NOW });
    expect(res.vectors.every((v) => v !== null)).toBe(true);
    // 2 texts, then 2 more would exceed 3/min: wait for the first booking to expire.
    const waits = vi.mocked(sleep).mock.calls.map(([ms]) => ms);
    expect(waits.length).toBeGreaterThanOrEqual(1);
    expect(waits.every((ms) => ms > 59_000 && ms <= 60_250)).toBe(true);
  });

  it('nulls invalid vectors instead of storing them', async () => {
    const wrongDims: EmbeddingProvider = {
      ...createMockEmbedder(768),
      embed: async (texts) => ({ vectors: texts.map(() => [1, 0, 0]), inputTokens: 1 }),
    };
    setLLMProvidersForTesting({ embedder: wrongDims });
    expect(await embedTexts(['x'], { now: NOW })).toMatchObject({
      vectors: [null],
      reason: 'invalid_output',
    });
  });

  it('never throws: no provider or provider errors yield nulls and a reason', async () => {
    setLLMProvidersForTesting({ embedder: null });
    expect(await embedTexts(['x', 'y'])).toEqual({
      vectors: [null, null],
      model: null,
      reason: 'no_provider',
    });

    const failing: EmbeddingProvider = {
      ...createMockEmbedder(768),
      embed: async () => {
        throw new ProviderError('quota exhausted', 'quota', 429);
      },
    };
    setLLMProvidersForTesting({ embedder: failing });
    expect(await embedTexts(['x', 'y'], { now: NOW })).toMatchObject({
      vectors: [null, null],
      reason: 'quota',
    });
  });
});
