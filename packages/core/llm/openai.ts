import type OpenAI from 'openai';
import type { Env } from '../env';
import { errorMessage } from '../util/errors';
import {
  kindForStatus,
  ProviderError,
  type EmbeddingProvider,
  type LLMProvider,
  type ModelTier,
  type ProviderRequest,
  type ProviderResponse,
} from './types';

/**
 * OpenAI via the official SDK and the Responses API (LLM_PROVIDER=openai). Notes:
 * - the SDK's own retries are off (`maxRetries: 0`): client.ts owns retries and cooldowns;
 * - no temperature (reasoning models reject it); LLM_THINKING_* maps to `reasoning.effort`;
 * - JSON replies use `text.format: json_schema` without strict mode (strict needs every
 *   property required and no defaults); zod validates the reply anyway;
 * - embeddings ask for 768 dimensions (text-embedding-3 models shorten natively).
 * The SDK is imported on first use, so Gemini-only deployments never load it.
 */

const TIMEOUT_MS = 60_000;

type OpenAIClient = Pick<OpenAI, 'responses' | 'embeddings'>;

async function defaultClient(apiKey: string): Promise<OpenAIClient> {
  const { default: OpenAISDK } = await import('openai');
  return new OpenAISDK({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
}

function headerValue(headers: unknown, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
  const v = (headers as Record<string, unknown>)[name];
  return typeof v === 'string' ? v : null;
}

/** Retry-After from `retry-after-ms` or `retry-after` (seconds). */
function retryAfterMs(headers: unknown): number | undefined {
  const ms = Number(headerValue(headers, 'retry-after-ms'));
  if (Number.isFinite(ms) && ms > 0) return ms;
  const s = Number(headerValue(headers, 'retry-after'));
  return Number.isFinite(s) && s > 0 ? s * 1000 : undefined;
}

export function toOpenAIError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  const e = err as {
    name?: string;
    status?: number;
    code?: string | null;
    headers?: unknown;
    message?: string;
  };
  const name = e?.name ?? '';
  // The SDK's error classes don't set `name`: connection failures, timeouts and aborts are
  // APIErrors whose `status` is undefined (APIConnection[Timeout]Error, APIUserAbortError).
  const statusless = typeof e === 'object' && e !== null && 'status' in e && e.status === undefined;
  if (statusless || /Timeout|Connection|Abort/i.test(name)) {
    return new ProviderError(`OpenAI request failed: ${errorMessage(err)}`, 'network');
  }
  if (typeof e?.status === 'number') {
    // A 429 is either a rate limit (retry) or an empty balance (insufficient_quota: don't).
    const kind = e.code === 'insufficient_quota' ? 'quota' : kindForStatus(e.status);
    const message = errorMessage(err).replace(/\s+/g, ' ').slice(0, 300);
    return new ProviderError(
      `OpenAI ${e.status}${e.code ? ` (${e.code})` : ''}: ${message}`,
      kind,
      e.status,
      e.status === 429 ? retryAfterMs(e.headers) : undefined,
    );
  }
  return new ProviderError(`OpenAI request failed: ${errorMessage(err)}`, 'unknown');
}

export function createOpenAIProvider(env: Env, apiKey: string, client?: OpenAIClient): LLMProvider {
  let sdk: Promise<OpenAIClient> | undefined = client ? Promise.resolve(client) : undefined;
  const getClient = () => (sdk ??= defaultClient(apiKey));

  const params = (req: ProviderRequest) => ({
    model: req.model,
    ...(req.system ? { instructions: req.system } : {}),
    input: req.messages.map((m) => ({ role: m.role, content: m.text })),
    max_output_tokens: req.maxOutputTokens,
    store: false,
    ...(req.thinking ? { reasoning: { effort: req.thinking } } : {}),
    ...(req.jsonSchema
      ? {
          text: {
            format: {
              type: 'json_schema' as const,
              name: 'reply',
              schema: req.jsonSchema,
              strict: false,
            },
          },
        }
      : {}),
  });

  return {
    name: 'openai',
    model: (tier: ModelTier) => (tier === 'smart' ? env.OPENAI_MODEL_SMART : env.OPENAI_MODEL_FAST),
    thinking: (tier: ModelTier) =>
      tier === 'smart' ? env.LLM_THINKING_SMART : env.LLM_THINKING_FAST,

    async generate(req: ProviderRequest): Promise<ProviderResponse> {
      try {
        const res = await (
          await getClient()
        ).responses.create(params(req), {
          ...(req.signal ? { signal: req.signal } : {}),
        });
        const text = res.output_text ?? '';
        const finishReason = res.incomplete_details?.reason ?? res.status ?? undefined;
        if (!text.trim()) {
          throw new ProviderError(
            `OpenAI returned no text (${finishReason ?? 'unknown'})`,
            'empty',
          );
        }
        return {
          text,
          inputTokens: res.usage?.input_tokens ?? 0,
          outputTokens: res.usage?.output_tokens ?? 0,
          finishReason: finishReason ? String(finishReason) : undefined,
        };
      } catch (err) {
        throw toOpenAIError(err);
      }
    },

    async *stream(req: ProviderRequest): AsyncIterable<string> {
      let events;
      try {
        events = await (
          await getClient()
        ).responses.create(
          { ...params(req), stream: true },
          { ...(req.signal ? { signal: req.signal } : {}) },
        );
      } catch (err) {
        throw toOpenAIError(err);
      }
      try {
        for await (const event of events) {
          if (event.type === 'response.output_text.delta') yield event.delta;
          else if (event.type === 'error') {
            throw new ProviderError(`OpenAI stream error: ${event.message}`, 'server');
          }
        }
      } catch (err) {
        throw toOpenAIError(err);
      }
    },
  };
}

export function createOpenAIEmbedder(
  env: Env,
  apiKey: string,
  client?: OpenAIClient,
): EmbeddingProvider {
  let sdk: Promise<OpenAIClient> | undefined = client ? Promise.resolve(client) : undefined;
  const getClient = () => (sdk ??= defaultClient(apiKey));
  const dimensions = env.EMBEDDING_DIM;
  return {
    name: 'openai',
    model: env.OPENAI_EMBEDDING_MODEL,
    dimensions,
    maxBatch: 128,
    async embed(texts: string[], signal?: AbortSignal) {
      try {
        const res = await (
          await getClient()
        ).embeddings.create(
          {
            model: env.OPENAI_EMBEDDING_MODEL,
            input: texts,
            dimensions,
            encoding_format: 'float',
          },
          { ...(signal ? { signal } : {}) },
        );
        const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
        if (vectors.length !== texts.length) {
          throw new ProviderError(
            `OpenAI returned ${vectors.length} embeddings for ${texts.length} texts`,
            'bad_request',
          );
        }
        return { vectors, inputTokens: res.usage?.prompt_tokens ?? 0 };
      } catch (err) {
        throw toOpenAIError(err);
      }
    },
  };
}
