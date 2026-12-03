import { describe, expect, it, vi } from 'vitest';
import { envSchema } from '../env';
import { createBedrockProvider, toBedrockError } from './bedrock';
import type { ProviderRequest } from './types';

const env = envSchema.parse({ LLM_PROVIDER: 'bedrock' });

const req = (over: Partial<ProviderRequest> = {}): ProviderRequest => ({
  feature: 'summary',
  model: 'apac.amazon.nova-lite-v1:0',
  system: 'Be brief.',
  messages: [{ role: 'user', text: 'Hi' }],
  maxOutputTokens: 100,
  ...over,
});

/** A service exception shaped like the AWS SDK's (name + $metadata). */
const awsError = (name: string, message: string, status?: number) =>
  Object.assign(new Error(message), {
    name,
    $metadata: status === undefined ? {} : { httpStatusCode: status },
  });

const reply = (text: string, stopReason = 'end_turn') => ({
  output: { message: { role: 'assistant', content: [{ text }] } },
  stopReason,
  usage: { inputTokens: 20, outputTokens: 4 },
});

type SentInput = Record<string, unknown> & { system?: Array<{ text: string }> };

/** Replays `responses` in order (an Error is thrown) and records each command's input. */
function fakeClient(...responses: unknown[]) {
  const sent: SentInput[] = [];
  const send = vi.fn(async (command: { input: SentInput }) => {
    sent.push(command.input);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  return { client: { send } as never, sent, send };
}

describe('toBedrockError', () => {
  it('maps service exceptions by name', () => {
    const throttled = toBedrockError(awsError('ThrottlingException', 'Too many requests', 429));
    expect(throttled).toMatchObject({ kind: 'rate_limit', status: 429 });
    expect(throttled.retryable).toBe(true);
    expect(toBedrockError(awsError('ServiceQuotaExceededException', 'Quota', 400)).kind).toBe(
      'quota',
    );
    expect(toBedrockError(awsError('AccessDeniedException', 'No model access', 403)).kind).toBe(
      'auth',
    );
    expect(
      toBedrockError(awsError('CredentialsProviderError', 'Could not load credentials')).kind,
    ).toBe('auth');
    expect(toBedrockError(awsError('ValidationException', 'Bad input', 400)).kind).toBe(
      'bad_request',
    );
  });

  it('falls back to the status, then to a network error', () => {
    expect(toBedrockError(awsError('SomethingNew', 'Unavailable', 503)).kind).toBe('server');
    expect(toBedrockError(new Error('getaddrinfo ENOTFOUND bedrock-runtime')).kind).toBe('network');
    expect(toBedrockError(awsError('AbortError', 'aborted')).kind).toBe('network');
  });
});

describe('createBedrockProvider', () => {
  it('sends a Converse request with structured output', async () => {
    const { client, sent } = fakeClient(reply('{"a":1}'));
    const provider = createBedrockProvider(env, client);
    const res = await provider.generate(req({ jsonSchema: { type: 'object' } }));

    expect(res).toEqual({
      text: '{"a":1}',
      inputTokens: 20,
      outputTokens: 4,
      finishReason: 'end_turn',
    });
    expect(sent[0]).toEqual({
      modelId: 'apac.amazon.nova-lite-v1:0',
      system: [{ text: 'Be brief.' }],
      messages: [{ role: 'user', content: [{ text: 'Hi' }] }],
      inferenceConfig: { maxTokens: 100 },
      outputConfig: {
        textFormat: {
          type: 'json_schema',
          structure: { jsonSchema: { schema: '{"type":"object"}', name: 'reply' } },
        },
      },
    });
    expect(provider.thinking('smart')).toBeUndefined();
  });

  it('uses BEDROCK_MODEL_FAST for the fast tier when set', () => {
    const { client } = fakeClient();
    expect(createBedrockProvider(env, client).model('fast')).toBe('apac.amazon.nova-lite-v1:0');
    const split = envSchema.parse({ BEDROCK_MODEL_FAST: 'apac.amazon.nova-micro-v1:0' });
    expect(createBedrockProvider(split, client).model('fast')).toBe('apac.amazon.nova-micro-v1:0');
    expect(createBedrockProvider(split, client).model('smart')).toBe('apac.amazon.nova-lite-v1:0');
  });

  it('puts the schema in the prompt for a model that rejects structured output, and remembers', async () => {
    const { client, sent } = fakeClient(
      awsError('ValidationException', 'This model does not support outputConfig.textFormat', 400),
      reply('{"a":1}'),
      reply('{"a":2}'),
    );
    const provider = createBedrockProvider(env, client);

    expect((await provider.generate(req({ jsonSchema: { type: 'object' } }))).text).toBe('{"a":1}');
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toHaveProperty('outputConfig');
    expect(sent[1]!.system![0]!.text).toContain('Be brief.');
    expect(sent[1]!.system![0]!.text).toContain('JSON Schema');
    expect(sent[1]!.system![0]!.text).toContain('{"type":"object"}');

    // The next request to that model skips the failing attempt.
    expect((await provider.generate(req({ jsonSchema: { type: 'object' } }))).text).toBe('{"a":2}');
    expect(sent).toHaveLength(3);
    expect(sent[2]).not.toHaveProperty('outputConfig');
  });

  it('does not retry other validation errors', async () => {
    const { client, send } = fakeClient(
      awsError('ValidationException', 'A conversation must start with a user message', 400),
    );
    const provider = createBedrockProvider(env, client);
    await expect(provider.generate(req({ jsonSchema: { type: 'object' } }))).rejects.toMatchObject({
      kind: 'bad_request',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('treats a reply without text as an error', async () => {
    const { client } = fakeClient(reply('', 'max_tokens'));
    const provider = createBedrockProvider(env, client);
    await expect(provider.generate(req())).rejects.toMatchObject({ kind: 'empty' });
  });

  it('streams the text deltas without structured output', async () => {
    const { client, sent } = fakeClient({
      stream: (async function* () {
        yield { messageStart: { role: 'assistant' } };
        yield { contentBlockDelta: { delta: { text: 'Hel' } } };
        yield { contentBlockDelta: { delta: { text: 'lo' } } };
        yield { messageStop: { stopReason: 'end_turn' } };
      })(),
    });
    const provider = createBedrockProvider(env, client);
    const chunks: string[] = [];
    for await (const chunk of provider.stream!(req({ jsonSchema: { type: 'object' } }))) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual(['Hel', 'lo']);
    expect(sent[0]).not.toHaveProperty('outputConfig');
  });
});
