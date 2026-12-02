import type { z } from 'zod';
import { getEnv } from '../env';
import type { LLMFeature } from '../settings';
import { backoffDelay, chunk, sleep } from '../util/concurrency';
import { errorSummary, LLMUnavailableError } from '../util/errors';
import { getLogger } from '../util/logger';
import { createGeminiEmbedder, createGeminiProvider } from './gemini';
import { parseJsonReply, toProviderSchema } from './json';
import { createMockEmbedder, createMockProvider } from './mock';
import {
  ProviderError,
  type ChatMessage,
  type EmbeddingProvider,
  type LLMProvider,
  type ModelTier,
  type ProviderName,
  type ProviderRequest,
  type ProviderResponse,
} from './types';
import { assertWithinCaps, recordUsage } from './usage';

/**
 * The only way the app talks to an LLM (SPEC §12): provider selection, daily + per-feature
 * caps, ≤3 tries with backoff on 429/5xx, a cooldown after quota errors, JSON → zod with
 * one corrective retry, and usage accounting. Failures surface as `LLMUnavailableError`
 * so every caller can fall back; a job must never crash because of the LLM.
 */

const MAX_TRIES = 3;
const RATE_LIMIT_COOLDOWN_MS = 5 * 60_000;
const QUOTA_COOLDOWN_MS = 30 * 60_000;
const AUTH_COOLDOWN_MS = 60 * 60_000;
const EMBED_TEXT_MAX_CHARS = 2_000;

// ── provider selection ────────────────────────────────────────────────────────

let llmOverride: LLMProvider | null | undefined;
let embedOverride: EmbeddingProvider | null | undefined;
let llmCached: LLMProvider | null | undefined;
let embedCached: EmbeddingProvider | null | undefined;
const cooldownUntil = new Map<ProviderName, number>();

export function getLLMProvider(): LLMProvider | null {
  if (llmOverride !== undefined) return llmOverride;
  if (llmCached !== undefined) return llmCached;
  const env = getEnv();
  switch (env.LLM_PROVIDER) {
    case 'gemini':
      llmCached = env.GEMINI_API_KEY ? createGeminiProvider(env, env.GEMINI_API_KEY) : null;
      break;
    case 'mock':
      llmCached = createMockProvider();
      break;
    default:
      // 'none', and providers whose adapters are not configured.
      llmCached = null;
  }
  return llmCached;
}

export function getEmbeddingProvider(): EmbeddingProvider | null {
  if (embedOverride !== undefined) return embedOverride;
  if (embedCached !== undefined) return embedCached;
  const env = getEnv();
  const choice = env.EMBEDDING_PROVIDER === 'auto' ? env.LLM_PROVIDER : env.EMBEDDING_PROVIDER;
  switch (choice) {
    case 'gemini':
      embedCached = env.GEMINI_API_KEY ? createGeminiEmbedder(env, env.GEMINI_API_KEY) : null;
      break;
    case 'mock':
      embedCached = createMockEmbedder(env.EMBEDDING_DIM);
      break;
    default:
      // 'none', and Bedrock (no 768-dim embedding model): lexical clustering.
      embedCached = null;
  }
  return embedCached;
}

/** Test hook: force providers (null = none). `resetLLMProviders()` undoes it. */
export function setLLMProvidersForTesting(p: {
  llm?: LLMProvider | null;
  embedder?: EmbeddingProvider | null;
}): void {
  if ('llm' in p) llmOverride = p.llm;
  if ('embedder' in p) embedOverride = p.embedder;
}

export function resetLLMProviders(): void {
  llmOverride = embedOverride = llmCached = embedCached = undefined;
  cooldownUntil.clear();
}

export function llmAvailable(): boolean {
  return getLLMProvider() !== null;
}

export function embeddingsAvailable(): boolean {
  return getEmbeddingProvider() !== null;
}

export function llmStatus() {
  const llm = getLLMProvider();
  const embed = getEmbeddingProvider();
  const now = Date.now();
  const cooling = (name?: ProviderName) => {
    const until = name ? cooldownUntil.get(name) : undefined;
    return until && until > now ? new Date(until).toISOString() : null;
  };
  return {
    provider: llm?.name ?? null,
    fastModel: llm?.model('fast') ?? null,
    smartModel: llm?.model('smart') ?? null,
    embeddingProvider: embed?.name ?? null,
    embeddingModel: embed?.model ?? null,
    coolingDownUntil: cooling(llm?.name),
  };
}

// ── retries, cooldowns, usage ─────────────────────────────────────────────────

function assertNotCoolingDown(name: ProviderName): void {
  const until = cooldownUntil.get(name);
  if (until && until > Date.now()) {
    throw new LLMUnavailableError(
      'quota',
      `${name} is cooling down after quota/rate-limit errors until ${new Date(until).toISOString()}`,
    );
  }
}

function toUnavailable(name: ProviderName, err: ProviderError): LLMUnavailableError {
  if (err.kind === 'quota') cooldownUntil.set(name, Date.now() + QUOTA_COOLDOWN_MS);
  if (err.kind === 'rate_limit') cooldownUntil.set(name, Date.now() + RATE_LIMIT_COOLDOWN_MS);
  if (err.kind === 'auth') cooldownUntil.set(name, Date.now() + AUTH_COOLDOWN_MS);
  const reason = err.kind === 'quota' || err.kind === 'rate_limit' ? 'quota' : 'error';
  return new LLMUnavailableError(reason, err.message, err);
}

/** Runs one provider request with caps, retries and usage accounting. */
async function withRetries<T extends { inputTokens: number }>(
  provider: { name: ProviderName },
  feature: LLMFeature,
  model: string,
  now: Date,
  run: () => Promise<T>,
  outputTokens: (r: T) => number,
): Promise<T> {
  const log = getLogger('llm');
  for (let attempt = 0; ; attempt++) {
    assertNotCoolingDown(provider.name);
    await assertWithinCaps(feature, now);
    try {
      const res = await run();
      await recordUsage({
        feature,
        provider: provider.name,
        model,
        inputTokens: res.inputTokens,
        outputTokens: outputTokens(res),
        now,
      });
      return res;
    } catch (err) {
      const pe =
        err instanceof ProviderError ? err : new ProviderError(errorSummary(err), 'unknown');
      await recordUsage({ feature, provider: provider.name, model, failures: 1, now }).catch(
        () => undefined,
      );
      const last = attempt + 1 >= MAX_TRIES;
      log.warn(
        { feature, model, kind: pe.kind, status: pe.status, attempt: attempt + 1, err: pe.message },
        'LLM request failed',
      );
      if (!pe.retryable || last) throw toUnavailable(provider.name, pe);
      await sleep(backoffDelay(attempt, 1_000, 15_000));
    }
  }
}

function requireLLM(): LLMProvider {
  const provider = getLLMProvider();
  if (!provider) {
    throw new LLMUnavailableError('no_provider', 'No LLM provider configured (set GEMINI_API_KEY)');
  }
  return provider;
}

// ── public API ────────────────────────────────────────────────────────────────

export interface LLMCall {
  feature: LLMFeature;
  tier?: ModelTier;
  system?: string;
  /** Single-turn prompt, or a full conversation (chat). */
  prompt?: string;
  messages?: ChatMessage[];
  maxOutputTokens?: number;
  now?: Date;
  signal?: AbortSignal;
}

export interface LLMResult<T> {
  data: T;
  provider: ProviderName;
  model: string;
}

function buildRequest(provider: LLMProvider, call: LLMCall, defaults: { maxOutputTokens: number }) {
  const tier = call.tier ?? 'fast';
  const messages = call.messages ?? [{ role: 'user' as const, text: call.prompt ?? '' }];
  const req: ProviderRequest = {
    feature: call.feature,
    model: provider.model(tier),
    system: call.system,
    messages,
    maxOutputTokens: call.maxOutputTokens ?? defaults.maxOutputTokens,
    thinking: provider.thinking(tier),
    signal: call.signal,
  };
  return req;
}

const outputTokensOf = (r: ProviderResponse) => r.outputTokens;

/** Structured output validated with zod; one corrective retry on invalid JSON. */
export async function generateJson<T>(
  call: LLMCall & { schema: z.ZodType<T> },
): Promise<LLMResult<T>> {
  const provider = requireLLM();
  const now = call.now ?? new Date();
  const base = buildRequest(provider, call, { maxOutputTokens: 4_096 });
  const req: ProviderRequest = { ...base, jsonSchema: toProviderSchema(call.schema) };
  const log = getLogger('llm');

  let messages = req.messages;
  let lastError = '';
  for (let pass = 0; pass < 2; pass++) {
    const res = await withRetries(
      provider,
      call.feature,
      req.model,
      now,
      () => provider.generate({ ...req, messages }),
      outputTokensOf,
    );
    const parsed = parseJsonReply(res.text, call.schema);
    if (parsed.ok) return { data: parsed.data, provider: provider.name, model: req.model };
    lastError = parsed.error;
    log.warn({ feature: call.feature, pass, error: parsed.error }, 'LLM returned invalid JSON');
    await recordUsage({
      feature: call.feature,
      provider: provider.name,
      model: req.model,
      calls: 0,
      failures: 1,
      now,
    }).catch(() => undefined);
    messages = [
      ...req.messages,
      { role: 'assistant', text: res.text.slice(0, 6_000) },
      {
        role: 'user',
        text: `Your reply did not match the required JSON schema:\n${parsed.error}\nReply again with JSON only.`,
      },
    ];
  }
  throw new LLMUnavailableError('invalid_output', `Invalid JSON from the model: ${lastError}`);
}

export async function generateText(call: LLMCall): Promise<LLMResult<string>> {
  const provider = requireLLM();
  const now = call.now ?? new Date();
  const req = buildRequest(provider, call, { maxOutputTokens: 2_048 });
  const res = await withRetries(
    provider,
    call.feature,
    req.model,
    now,
    () => provider.generate(req),
    outputTokensOf,
  );
  return { data: res.text.trim(), provider: provider.name, model: req.model };
}

export interface EmbedOutcome {
  /** One entry per input; null where embedding failed or was skipped. */
  vectors: Array<number[] | null>;
  model: string | null;
  /** Why some/all vectors are null, if they are. */
  reason?: 'no_provider' | 'cap_reached' | 'quota' | 'error' | 'invalid_output';
}

/** Batched embeddings. Never throws: failures yield nulls (callers cluster lexically). */
export async function embedTexts(
  texts: string[],
  opts: { now?: Date } = {},
): Promise<EmbedOutcome> {
  const provider = getEmbeddingProvider();
  const vectors: Array<number[] | null> = texts.map(() => null);
  if (!provider) return { vectors, model: null, reason: 'no_provider' };
  if (texts.length === 0) return { vectors, model: provider.model };
  const now = opts.now ?? new Date();
  const log = getLogger('llm');
  const indexes = texts.map((_, i) => i);
  let reason: EmbedOutcome['reason'];

  for (const batch of chunk(indexes, provider.maxBatch)) {
    try {
      const res = await withRetries(
        provider,
        'embed',
        provider.model,
        now,
        () => provider.embed(batch.map((i) => texts[i]!.slice(0, EMBED_TEXT_MAX_CHARS))),
        () => 0,
      );
      res.vectors.forEach((v, j) => {
        const ok =
          v.length === provider.dimensions && v.every(Number.isFinite) && v.some((x) => x !== 0);
        vectors[batch[j]!] = ok ? v : null;
        if (!ok) reason = 'invalid_output';
      });
    } catch (err) {
      reason = err instanceof LLMUnavailableError ? err.reason : 'error';
      log.warn({ err: errorSummary(err), reason, batch: batch.length }, 'embedding batch failed');
      break; // caps/quota/outages affect the remaining batches too
    }
  }
  return { vectors, model: provider.model, ...(reason ? { reason } : {}) };
}
