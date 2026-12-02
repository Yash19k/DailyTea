import { ApiError, GoogleGenAI, ThinkingLevel as GeminiThinkingLevel } from '@google/genai';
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
  type ThinkingLevel,
} from './types';

/**
 * Gemini via `@google/genai`. Notes (see CLAUDE.md "Gemini"):
 * - never send temperature/top_p/top_k (newer models reject them);
 * - the SDK only retries when given retryOptions — we don't, client.ts owns retries;
 * - gemini-embedding-2 has no taskType: the task goes in a text prefix, and each text must
 *   be its own Content (a list of strings as one Content yields ONE aggregated vector).
 */

const GENERATE_TIMEOUT_MS = 60_000;
const EMBED_TIMEOUT_MS = 30_000;

const THINKING: Record<ThinkingLevel, GeminiThinkingLevel> = {
  minimal: GeminiThinkingLevel.MINIMAL,
  low: GeminiThinkingLevel.LOW,
  medium: GeminiThinkingLevel.MEDIUM,
  high: GeminiThinkingLevel.HIGH,
};

export function toGeminiError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof ApiError) {
    const message = errorMessage(err).replace(/\s+/g, ' ').slice(0, 400);
    // Daily free-tier exhaustion is also a 429, but retrying today is pointless.
    const kind =
      err.status === 429 && /per ?day|PerDay|daily/i.test(message)
        ? 'quota'
        : kindForStatus(err.status);
    return new ProviderError(`Gemini ${err.status}: ${message}`, kind, err.status);
  }
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return new ProviderError('Gemini request timed out', 'network');
  }
  if (err instanceof TypeError && /fetch failed|network|socket/i.test(err.message)) {
    return new ProviderError(`Gemini network error: ${err.message}`, 'network');
  }
  return new ProviderError(`Gemini request failed: ${errorMessage(err)}`, 'unknown');
}

export function createGeminiProvider(env: Env, apiKey: string): LLMProvider {
  const ai = new GoogleGenAI({ apiKey });
  return {
    name: 'gemini',
    model: (tier: ModelTier) => (tier === 'smart' ? env.LLM_MODEL_SMART : env.LLM_MODEL_FAST),
    thinking: (tier: ModelTier) =>
      tier === 'smart' ? env.LLM_THINKING_SMART : env.LLM_THINKING_FAST,

    async generate(req: ProviderRequest): Promise<ProviderResponse> {
      try {
        const res = await ai.models.generateContent({
          model: req.model,
          contents: req.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.text }],
          })),
          config: {
            ...(req.system ? { systemInstruction: req.system } : {}),
            maxOutputTokens: req.maxOutputTokens,
            ...(req.jsonSchema
              ? { responseMimeType: 'application/json', responseJsonSchema: req.jsonSchema }
              : {}),
            ...(req.thinking ? { thinkingConfig: { thinkingLevel: THINKING[req.thinking] } } : {}),
            httpOptions: { timeout: GENERATE_TIMEOUT_MS },
            ...(req.signal ? { abortSignal: req.signal } : {}),
          },
        });
        const text = res.text ?? '';
        const finishReason = res.candidates?.[0]?.finishReason;
        if (!text.trim()) {
          throw new ProviderError(
            `Gemini returned no text (finishReason ${finishReason ?? 'unknown'})`,
            'empty',
          );
        }
        const usage = res.usageMetadata;
        return {
          text,
          inputTokens: usage?.promptTokenCount ?? 0,
          outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
          finishReason: finishReason ? String(finishReason) : undefined,
        };
      } catch (err) {
        throw toGeminiError(err);
      }
    },

    async *stream(req: ProviderRequest): AsyncIterable<string> {
      let stream;
      try {
        stream = await ai.models.generateContentStream({
          model: req.model,
          contents: req.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.text }],
          })),
          config: {
            ...(req.system ? { systemInstruction: req.system } : {}),
            maxOutputTokens: req.maxOutputTokens,
            ...(req.thinking ? { thinkingConfig: { thinkingLevel: THINKING[req.thinking] } } : {}),
            httpOptions: { timeout: GENERATE_TIMEOUT_MS },
            ...(req.signal ? { abortSignal: req.signal } : {}),
          },
        });
      } catch (err) {
        throw toGeminiError(err);
      }
      try {
        for await (const chunk of stream) {
          if (chunk.text) yield chunk.text;
        }
      } catch (err) {
        throw toGeminiError(err);
      }
    },
  };
}

/** Prefix that states the embedding task (gemini-embedding-2 has no taskType field). */
export const GEMINI_EMBED_PREFIX = 'task: clustering | query: ';

export function createGeminiEmbedder(env: Env, apiKey: string): EmbeddingProvider {
  const ai = new GoogleGenAI({ apiKey });
  const dimensions = env.EMBEDDING_DIM;
  return {
    name: 'gemini',
    model: env.EMBEDDING_MODEL,
    dimensions,
    maxBatch: 64,
    async embed(texts: string[], signal?: AbortSignal) {
      try {
        const res = await ai.models.embedContent({
          model: env.EMBEDDING_MODEL,
          // One Content per text → one vector per text.
          contents: texts.map((t) => ({ parts: [{ text: GEMINI_EMBED_PREFIX + t }] })),
          config: {
            outputDimensionality: dimensions,
            httpOptions: { timeout: EMBED_TIMEOUT_MS },
            ...(signal ? { abortSignal: signal } : {}),
          },
        });
        const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length !== texts.length) {
          throw new ProviderError(
            `Gemini returned ${vectors.length} embeddings for ${texts.length} texts`,
            'bad_request',
          );
        }
        return { vectors, inputTokens: res.usageMetadata?.promptTokenCount ?? 0 };
      } catch (err) {
        throw toGeminiError(err);
      }
    },
  };
}
