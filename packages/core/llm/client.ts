import type { z } from 'zod';
import { getEnv } from '../env';
import type { LLMFeature } from '../settings';
import { backoffDelay, chunk, sleep } from '../util/concurrency';
import { errorSummary, LLMUnavailableError } from '../util/errors';
import { getLogger } from '../util/logger';
import { createBedrockProvider } from './bedrock';
import { createGeminiEmbedder, createGeminiProvider } from './gemini';
import { parseJsonReply, toProviderSchema } from './json';
import { createMockEmbedder, createMockProvider } from './mock';
import { createOpenAIEmbedder, createOpenAIProvider } from './openai';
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
/** A provider's "retry in N s" is honoured up to this long; longer waits become a cooldown. */
const MAX_RETRY_AFTER_MS = 65_000;
const RATE_LIMIT_COOLDOWN_MS = 5 * 60_000;
const QUOTA_COOLDOWN_MS = 30 * 60_000;
/**
 * An overloaded model (5xx after every retry) is skipped for a while, so callers fall back
 * fast. The pause doubles while it stays overloaded (2, 4, 8, 16, 30 min): failed calls
 * count against the daily caps too.
 */
const SERVER_COOLDOWN_MS = 2 * 60_000;
const MAX_SERVER_COOLDOWN_MS = 30 * 60_000;
const AUTH_COOLDOWN_MS = 60 * 60_000;
const EMBED_TEXT_MAX_CHARS = 2_000;

// ── provider selection ────────────────────────────────────────────────────────

let llmOverride: LLMProvider | null | undefined;
let embedOverride: EmbeddingProvider | null | undefined;
let llmCached: LLMProvider | null | undefined;
let embedCached: EmbeddingProvider | null | undefined;
/**
 * Cooldowns: auth problems stop the whole provider (`gemini`); rate limits and quotas are
 * per model (`gemini:gemini-embedding-2`), so a busy embedder doesn't block classification.
 */
const cooldownUntil = new Map<string, number>();
/** Overload cooldowns in a row per model, until it answers again. */
const overloadStreak = new Map<string, number>();
const modelKey = (name: ProviderName, model: string) => `${name}:${model}`;
/** Recent embedding requests per model (real time), for `maxPerMinute` pacing. */
const embedLog = new Map<string, Array<{ at: number; texts: number }>>();

export function getLLMProvider(): LLMProvider | null {
  if (llmOverride !== undefined) return llmOverride;
  if (llmCached !== undefined) return llmCached;
  const env = getEnv();
  switch (env.LLM_PROVIDER) {
    case 'gemini':
      llmCached = env.GEMINI_API_KEY ? createGeminiProvider(env, env.GEMINI_API_KEY) : null;
      break;
    case 'openai':
      llmCached = env.OPENAI_API_KEY ? createOpenAIProvider(env, env.OPENAI_API_KEY) : null;
      break;
    case 'bedrock':
      // Credentials come from the AWS default chain when the first request is made.
      llmCached = createBedrockProvider(env);
      break;
    case 'mock':
      llmCached = createMockProvider();
      break;
    default:
      llmCached = null; // 'none'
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
    case 'openai':
      embedCached = env.OPENAI_API_KEY ? createOpenAIEmbedder(env, env.OPENAI_API_KEY) : null;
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
  overloadStreak.clear();
  embedLog.clear();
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
  /** The latest cooldown on the provider or any of its models. */
  const cooling = (name?: ProviderName) => {
    let until = 0;
    for (const [key, t] of cooldownUntil) {
      if (name && (key === name || key.startsWith(`${name}:`))) until = Math.max(until, t);
    }
    return until > now ? new Date(until).toISOString() : null;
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

function assertNotCoolingDown(name: ProviderName, model: string): void {
  const until = Math.max(
    cooldownUntil.get(name) ?? 0,
    cooldownUntil.get(modelKey(name, model)) ?? 0,
  );
  if (until > Date.now()) {
    throw new LLMUnavailableError(
      'quota',
      `${name} (${model}) is cooling down after rate-limit, quota or overload errors until ${new Date(until).toISOString()}`,
    );
  }
}

function toUnavailable(name: ProviderName, model: string, err: ProviderError): LLMUnavailableError {
  const key = modelKey(name, model);
  if (err.kind === 'quota') cooldownUntil.set(key, Date.now() + QUOTA_COOLDOWN_MS);
  if (err.kind === 'rate_limit') {
    const wait = Math.max(err.retryAfterMs ?? 0, RATE_LIMIT_COOLDOWN_MS);
    cooldownUntil.set(key, Date.now() + wait);
  }
  if (err.kind === 'auth') cooldownUntil.set(name, Date.now() + AUTH_COOLDOWN_MS);
  if (err.kind === 'server') {
    const streak = (overloadStreak.get(key) ?? 0) + 1;
    overloadStreak.set(key, streak);
    const wait = Math.min(SERVER_COOLDOWN_MS * 2 ** (streak - 1), MAX_SERVER_COOLDOWN_MS);
    cooldownUntil.set(key, Date.now() + wait);
  }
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
    assertNotCoolingDown(provider.name, model);
    await assertWithinCaps(feature, now);
    try {
      const res = await run();
      overloadStreak.delete(modelKey(provider.name, model));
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
      const tooLong = (pe.retryAfterMs ?? 0) > MAX_RETRY_AFTER_MS;
      if (!pe.retryable || last || tooLong) throw toUnavailable(provider.name, model, pe);
      // "Retry in 10 s" (per-minute quotas) beats guessing with exponential backoff.
      await sleep(
        pe.retryAfterMs !== undefined
          ? pe.retryAfterMs + 250
          : backoffDelay(attempt, 1_000, 15_000),
      );
    }
  }
}

function requireLLM(): LLMProvider {
  const provider = getLLMProvider();
  if (!provider) {
    const { LLM_PROVIDER } = getEnv();
    throw new LLMUnavailableError(
      'no_provider',
      `No LLM provider configured (LLM_PROVIDER=${LLM_PROVIDER}; set its API key)`,
    );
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

const approxTokens = (text: string) => Math.ceil(text.length / 4);

/**
 * Streams a text reply (Ask about this story). Caps and cooldowns are checked first. A
 * stream that fails before its first chunk falls back to one non-streamed call (which
 * retries); a failure mid-stream ends it with LLMUnavailableError. Usage is recorded when
 * the stream ends, with token counts estimated from the text.
 */
export async function* streamText(call: LLMCall): AsyncGenerator<string> {
  const provider = requireLLM();
  if (!provider.stream) {
    yield (await generateText(call)).data;
    return;
  }
  const now = call.now ?? new Date();
  const req = buildRequest(provider, call, { maxOutputTokens: 1_024 });
  assertNotCoolingDown(provider.name, req.model);
  await assertWithinCaps(call.feature, now);

  let out = '';
  try {
    for await (const piece of provider.stream(req)) {
      out += piece;
      yield piece;
    }
  } catch (err) {
    const pe =
      err instanceof ProviderError ? err : new ProviderError(errorSummary(err), 'unknown');
    await recordUsage({
      feature: call.feature,
      provider: provider.name,
      model: req.model,
      failures: 1,
      now,
    }).catch(() => undefined);
    getLogger('llm').warn(
      { feature: call.feature, model: req.model, kind: pe.kind, sent: out.length },
      'LLM stream failed',
    );
    if (out === '' && pe.retryable && !call.signal?.aborted) {
      yield (await generateText(call)).data;
      return;
    }
    throw toUnavailable(provider.name, req.model, pe);
  }
  overloadStreak.delete(modelKey(provider.name, req.model));
  const input = [req.system ?? '', ...req.messages.map((m) => m.text)].join('\n');
  await recordUsage({
    feature: call.feature,
    provider: provider.name,
    model: req.model,
    inputTokens: approxTokens(input),
    outputTokens: approxTokens(out),
    now,
  });
}

export interface EmbedOutcome {
  /** One entry per input; null where embedding failed or was skipped. */
  vectors: Array<number[] | null>;
  model: string | null;
  /** Why some/all vectors are null, if they are. */
  reason?: 'no_provider' | 'cap_reached' | 'quota' | 'error' | 'invalid_output';
}

/**
 * Waits until `texts` more fit in the provider's per-minute budget (a sliding minute of
 * real time), then books them. Only long backfills ever wait: an ingest run embeds a few
 * dozen articles.
 */
async function paceEmbeddings(provider: EmbeddingProvider, texts: number): Promise<void> {
  const limit = provider.maxPerMinute;
  if (!limit) return;
  const key = modelKey(provider.name, provider.model);
  const now = Date.now();
  const log = (embedLog.get(key) ?? []).filter((e) => e.at > now - 60_000);
  let used = log.reduce((n, e) => n + e.texts, 0);
  let wait = 0;
  // The oldest bookings expire first; wait until enough of them have.
  for (const e of log) {
    if (used + texts <= limit) break;
    used -= e.texts;
    wait = e.at + 60_000 - now;
  }
  if (wait > 0) {
    getLogger('llm').debug({ waitMs: wait, texts }, 'pacing embeddings (per-minute limit)');
    await sleep(wait + 250);
  }
  log.push({ at: Date.now(), texts });
  embedLog.set(key, log);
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
      await paceEmbeddings(provider, batch.length);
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
