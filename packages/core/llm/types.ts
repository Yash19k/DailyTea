/**
 * Provider-neutral LLM interfaces. Adapters (gemini, bedrock, openai, mock) only translate
 * requests and errors; caps, usage, retries and JSON validation live in `client.ts`.
 */

export type ProviderName = 'gemini' | 'bedrock' | 'openai' | 'mock';
export type ModelTier = 'fast' | 'smart';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ProviderRequest {
  /** Logical feature (for logs and the mock provider). */
  feature: string;
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** Ask for JSON matching this JSON Schema (validated again with zod by the client). */
  jsonSchema?: Record<string, unknown>;
  thinking?: ThinkingLevel;
  signal?: AbortSignal;
}

export interface ProviderResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  finishReason?: string;
}

export interface LLMProvider {
  readonly name: ProviderName;
  model(tier: ModelTier): string;
  thinking(tier: ModelTier): ThinkingLevel | undefined;
  generate(req: ProviderRequest): Promise<ProviderResponse>;
  /** Streams text chunks; providers without streaming may omit it (client falls back). */
  stream?(req: ProviderRequest): AsyncIterable<string>;
}

export interface EmbeddingProvider {
  readonly name: ProviderName;
  readonly model: string;
  readonly dimensions: number;
  /** Texts per request. */
  readonly maxBatch: number;
  /** Texts the provider accepts per minute (each text counts as a request), if limited. */
  readonly maxPerMinute?: number;
  /** One vector per input text, in order. */
  embed(
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; inputTokens: number }>;
}

export type ProviderErrorKind =
  | 'rate_limit' // 429: back off and retry; repeated → quota cooldown
  | 'quota' // credits/quota exhausted (402 etc.): don't retry
  | 'server' // 5xx: retry
  | 'network' // fetch failed / timeout: retry
  | 'bad_request' // 400: our bug or unsupported option: don't retry
  | 'auth' // 401/403: bad key: don't retry
  | 'empty' // no text (safety block / max tokens)
  | 'unknown';

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set(['rate_limit', 'server', 'network']);

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly kind: ProviderErrorKind,
    public readonly status?: number,
    /** How long the provider asked us to wait (e.g. Gemini's RetryInfo.retryDelay). */
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

/** Maps an HTTP status to an error kind (shared by adapters). */
export function kindForStatus(status: number | undefined): ProviderErrorKind {
  if (status === undefined) return 'network';
  if (status === 429) return 'rate_limit';
  if (status === 402) return 'quota';
  if (status === 401 || status === 403) return 'auth';
  if (status === 408 || status >= 500) return status === 408 ? 'network' : 'server';
  if (status >= 400) return 'bad_request';
  return 'unknown';
}
