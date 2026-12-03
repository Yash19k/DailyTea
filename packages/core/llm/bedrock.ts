import type * as BedrockSdk from '@aws-sdk/client-bedrock-runtime';
import type {
  BedrockRuntimeClient,
  ConverseCommandInput,
  ConverseStreamCommandInput,
} from '@aws-sdk/client-bedrock-runtime';
import type { Env } from '../env';
import { errorMessage } from '../util/errors';
import {
  kindForStatus,
  ProviderError,
  type LLMProvider,
  type ModelTier,
  type ProviderErrorKind,
  type ProviderRequest,
  type ProviderResponse,
} from './types';

/**
 * Amazon Bedrock via the Converse API (LLM_PROVIDER=bedrock). Notes (see CLAUDE.md):
 * - from ap-south-1, Nova models need an inference profile id (`apac.amazon.nova-lite-v1:0`);
 * - credentials come from the default AWS chain (Lambda role, env, profile);
 * - JSON replies use `outputConfig.textFormat` (json_schema). A model that rejects it is
 *   remembered and asked again with the schema in the system prompt instead;
 * - the SDK's retries are off (`maxAttempts: 1`): client.ts owns retries and cooldowns;
 * - no Bedrock model embeds at 768 dims, so embeddings come from another provider
 *   (EMBEDDING_PROVIDER) or clustering stays lexical.
 * The SDK is imported on first use, so other deployments never load it.
 */

type SendClient = Pick<BedrockRuntimeClient, 'send'>;

const NAME_KINDS: Record<string, ProviderErrorKind> = {
  ThrottlingException: 'rate_limit',
  ServiceQuotaExceededException: 'quota',
  ModelTimeoutException: 'network',
  ModelNotReadyException: 'server',
  ModelErrorException: 'server',
  ModelStreamErrorException: 'server',
  InternalServerException: 'server',
  ServiceUnavailableException: 'server',
  AccessDeniedException: 'auth',
  UnrecognizedClientException: 'auth',
  ExpiredTokenException: 'auth',
  CredentialsProviderError: 'auth',
  ValidationException: 'bad_request',
  ResourceNotFoundException: 'bad_request',
};

export function toBedrockError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  const name = e?.name ?? '';
  const status = e?.$metadata?.httpStatusCode;
  if (name === 'AbortError' || name === 'TimeoutError') {
    return new ProviderError('Bedrock request timed out or was aborted', 'network');
  }
  const kind = NAME_KINDS[name] ?? (status !== undefined ? kindForStatus(status) : 'network');
  const message = errorMessage(err).replace(/\s+/g, ' ').slice(0, 300);
  return new ProviderError(`Bedrock ${name || status || 'error'}: ${message}`, kind, status);
}

/** A ValidationException that is about structured output, not about the request itself. */
const STRUCTURED_REJECTED =
  /output ?config|structured output|json.?schema|text ?format|response format/i;

const schemaInstruction = (schema: Record<string, unknown>) =>
  `Reply with a single JSON value that matches this JSON Schema, and nothing else:\n${JSON.stringify(schema)}`;

export function createBedrockProvider(env: Env, client?: SendClient): LLMProvider {
  const region = env.BEDROCK_REGION ?? env.AWS_REGION;
  let sdk: Promise<typeof BedrockSdk> | undefined;
  const loadSdk = () => (sdk ??= import('@aws-sdk/client-bedrock-runtime'));
  let made: SendClient | undefined = client;
  const getClient = async (): Promise<SendClient> => {
    if (made) return made;
    const { BedrockRuntimeClient: Client } = await loadSdk();
    made = new Client({ region, maxAttempts: 1 });
    return made;
  };
  /** Models that rejected `outputConfig` (per process). */
  const noStructuredOutput = new Set<string>();

  const input = (req: ProviderRequest, structured: boolean): ConverseCommandInput => {
    const system = [
      req.system,
      req.jsonSchema && !structured ? schemaInstruction(req.jsonSchema) : undefined,
    ].filter(Boolean) as string[];
    return {
      modelId: req.model,
      ...(system.length ? { system: [{ text: system.join('\n\n') }] } : {}),
      messages: req.messages.map((m) => ({ role: m.role, content: [{ text: m.text }] })),
      inferenceConfig: { maxTokens: req.maxOutputTokens },
      ...(req.jsonSchema && structured
        ? {
            outputConfig: {
              textFormat: {
                type: 'json_schema',
                structure: {
                  jsonSchema: { schema: JSON.stringify(req.jsonSchema), name: 'reply' },
                },
              },
            },
          }
        : {}),
    };
  };

  async function converse(req: ProviderRequest, structured: boolean): Promise<ProviderResponse> {
    const { ConverseCommand } = await loadSdk();
    const res = await (
      await getClient()
    ).send(new ConverseCommand(input(req, structured)), {
      ...(req.signal ? { abortSignal: req.signal } : {}),
    });
    const text = (res.output?.message?.content ?? []).map((c) => c.text ?? '').join('');
    if (!text.trim()) {
      throw new ProviderError(
        `Bedrock returned no text (stopReason ${res.stopReason ?? 'unknown'})`,
        'empty',
      );
    }
    return {
      text,
      inputTokens: res.usage?.inputTokens ?? 0,
      outputTokens: res.usage?.outputTokens ?? 0,
      finishReason: res.stopReason,
    };
  }

  return {
    name: 'bedrock',
    model: (tier: ModelTier) =>
      tier === 'fast' ? (env.BEDROCK_MODEL_FAST ?? env.BEDROCK_MODEL_ID) : env.BEDROCK_MODEL_ID,
    // Thinking levels are Gemini/OpenAI settings; Nova has no reasoning effort.
    thinking: () => undefined,

    async generate(req: ProviderRequest): Promise<ProviderResponse> {
      const structured = Boolean(req.jsonSchema) && !noStructuredOutput.has(req.model);
      try {
        return await converse(req, structured);
      } catch (err) {
        const pe = toBedrockError(err);
        if (structured && pe.kind === 'bad_request' && STRUCTURED_REJECTED.test(pe.message)) {
          noStructuredOutput.add(req.model);
          try {
            return await converse(req, false);
          } catch (retryErr) {
            throw toBedrockError(retryErr);
          }
        }
        throw pe;
      }
    },

    async *stream(req: ProviderRequest): AsyncIterable<string> {
      let events;
      try {
        const { ConverseStreamCommand } = await loadSdk();
        const res = await (
          await getClient()
        ).send(new ConverseStreamCommand(input(req, false) as ConverseStreamCommandInput), {
          ...(req.signal ? { abortSignal: req.signal } : {}),
        });
        events = res.stream;
      } catch (err) {
        throw toBedrockError(err);
      }
      if (!events) throw new ProviderError('Bedrock returned no stream', 'empty');
      try {
        for await (const event of events) {
          const text = event.contentBlockDelta?.delta?.text;
          if (text) yield text;
        }
      } catch (err) {
        throw toBedrockError(err);
      }
    },
  };
}
