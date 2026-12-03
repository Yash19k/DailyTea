import {
  APIConnectionTimeoutError,
  APIUserAbortError,
  AuthenticationError,
  InternalServerError,
  RateLimitError,
} from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { envSchema } from '../env';
import { createOpenAIEmbedder, createOpenAIProvider, toOpenAIError } from './openai';
import type { ProviderRequest } from './types';

const env = envSchema.parse({ LLM_PROVIDER: 'openai', LLM_THINKING_SMART: 'low' });

const req = (over: Partial<ProviderRequest> = {}): ProviderRequest => ({
  feature: 'summary',
  model: 'gpt-6.1-terra',
  system: 'Be brief.',
  messages: [{ role: 'user', text: 'Hi' }],
  maxOutputTokens: 100,
  ...over,
});

/** Just enough of the SDK client: `responses.create` and `embeddings.create`. */
function fakeClient() {
  const create = vi.fn(async (params: { stream?: boolean }): Promise<unknown> => {
    if (params.stream) {
      return (async function* () {
        yield { type: 'response.output_text.delta', delta: 'Hel' };
        yield { type: 'response.output_text.delta', delta: 'lo' };
        yield { type: 'response.completed' };
      })();
    }
    return {
      output_text: '{"ok":true}',
      status: 'completed',
      incomplete_details: null,
      usage: { input_tokens: 12, output_tokens: 5 },
    };
  });
  const embed = vi.fn(async () => ({
    data: [
      { index: 1, embedding: [0, 1] },
      { index: 0, embedding: [1, 0] },
    ],
    usage: { prompt_tokens: 9 },
  }));
  const client = { responses: { create }, embeddings: { create: embed } } as never;
  return { client, create, embed };
}

describe('toOpenAIError', () => {
  it('retries a rate limit after the advised delay, but not an empty balance', () => {
    const limited = toOpenAIError(
      new RateLimitError(
        429,
        { message: 'Rate limit reached', code: 'rate_limit_exceeded' },
        undefined,
        new Headers({ 'retry-after-ms': '1500' }),
      ),
    );
    expect(limited).toMatchObject({ kind: 'rate_limit', status: 429, retryAfterMs: 1500 });
    expect(limited.retryable).toBe(true);

    const seconds = toOpenAIError(
      new RateLimitError(
        429,
        { message: 'Slow down' },
        undefined,
        new Headers({ 'retry-after': '7' }),
      ),
    );
    expect(seconds.retryAfterMs).toBe(7000);

    const broke = toOpenAIError(
      new RateLimitError(
        429,
        { message: 'You exceeded your current quota', code: 'insufficient_quota' },
        undefined,
        new Headers(),
      ),
    );
    expect(broke).toMatchObject({ kind: 'quota', status: 429 });
    expect(broke.retryable).toBe(false);
  });

  it('maps statuses, and connection failures (SDK errors set no name) to network', () => {
    const auth = new AuthenticationError(
      401,
      { message: 'Incorrect API key' },
      undefined,
      new Headers(),
    );
    expect(toOpenAIError(auth).kind).toBe('auth');
    const server = new InternalServerError(503, undefined, 'overloaded', new Headers());
    expect(toOpenAIError(server).kind).toBe('server');
    expect(toOpenAIError(new APIConnectionTimeoutError()).kind).toBe('network');
    expect(toOpenAIError(new APIConnectionTimeoutError()).retryable).toBe(true);
    expect(toOpenAIError(new APIUserAbortError()).kind).toBe('network');
    expect(toOpenAIError(new Error('boom')).kind).toBe('unknown');
  });
});

describe('createOpenAIProvider', () => {
  it('sends a Responses API request with reasoning effort and a JSON schema', async () => {
    const { client, create } = fakeClient();
    const provider = createOpenAIProvider(env, 'sk-test', client);
    const res = await provider.generate(req({ jsonSchema: { type: 'object' }, thinking: 'low' }));

    expect(res).toEqual({
      text: '{"ok":true}',
      inputTokens: 12,
      outputTokens: 5,
      finishReason: 'completed',
    });
    expect(create).toHaveBeenCalledWith(
      {
        model: 'gpt-6.1-terra',
        instructions: 'Be brief.',
        input: [{ role: 'user', content: 'Hi' }],
        max_output_tokens: 100,
        store: false,
        reasoning: { effort: 'low' },
        text: {
          format: { type: 'json_schema', name: 'reply', schema: { type: 'object' }, strict: false },
        },
      },
      {},
    );
    expect(provider.model('smart')).toBe('gpt-6.1-terra');
    expect(provider.model('fast')).toBe('gpt-6-luna');
    expect(provider.thinking('smart')).toBe('low');
    expect(provider.thinking('fast')).toBeUndefined();
  });

  it('treats a reply without text as an error', async () => {
    const { client, create } = fakeClient();
    create.mockResolvedValueOnce({
      output_text: '',
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
    });
    const provider = createOpenAIProvider(env, 'sk-test', client);
    await expect(provider.generate(req())).rejects.toMatchObject({ kind: 'empty' });
  });

  it('maps errors thrown by the SDK', async () => {
    const { client, create } = fakeClient();
    create.mockRejectedValueOnce(new APIConnectionTimeoutError());
    const provider = createOpenAIProvider(env, 'sk-test', client);
    await expect(provider.generate(req())).rejects.toMatchObject({ kind: 'network' });
  });

  it('streams the text deltas', async () => {
    const { client, create } = fakeClient();
    const provider = createOpenAIProvider(env, 'sk-test', client);
    const chunks: string[] = [];
    for await (const chunk of provider.stream!(req())) chunks.push(chunk);
    expect(chunks).toEqual(['Hel', 'lo']);
    expect(create.mock.calls[0]![0]).toMatchObject({ stream: true, model: 'gpt-6.1-terra' });
  });
});

describe('createOpenAIEmbedder', () => {
  it('asks for EMBEDDING_DIM dimensions and returns the vectors in input order', async () => {
    const { client, embed } = fakeClient();
    const embedder = createOpenAIEmbedder(env, 'sk-test', client);
    expect(await embedder.embed(['a', 'b'])).toEqual({
      vectors: [
        [1, 0],
        [0, 1],
      ],
      inputTokens: 9,
    });
    expect(embed).toHaveBeenCalledWith(
      {
        model: 'text-embedding-3-small',
        input: ['a', 'b'],
        dimensions: 768,
        encoding_format: 'float',
      },
      {},
    );
  });

  it('rejects a reply with the wrong number of vectors', async () => {
    const { client } = fakeClient();
    const embedder = createOpenAIEmbedder(env, 'sk-test', client);
    await expect(embedder.embed(['a', 'b', 'c'])).rejects.toMatchObject({ kind: 'bad_request' });
  });
});
