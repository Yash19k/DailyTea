import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { streamText } from '../llm/client';
import { chatSystemPrompt } from '../llm/prompts/chat';
import type { SummaryInput } from '../llm/prompts/summary';
import type { ChatMessage } from '../llm/types';
import type { AiSummary } from '../shared/summary';
import { extractiveFallback, loadSummaryInput } from '../summaries/input';
import { cachedSummaries } from '../summaries/service';
import { LLMUnavailableError, NotFoundError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * Ask about this story (SPEC §11.4): a stateless chat over one story's context. The client
 * keeps the conversation (≤ 6 questions) and sends it whole; nothing is stored here.
 */

export const CHAT_MAX_TURNS = 6;
export const CHAT_MAX_QUESTION_CHARS = 500;
const MAX_ANSWER_CHARS = 4_000;
const MAX_OUTPUT_TOKENS = 700;

export const chatRequestSchema = z
  .object({
    messages: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().trim().min(1).max(MAX_ANSWER_CHARS),
        }),
      )
      .min(1)
      .max(CHAT_MAX_TURNS * 2 - 1),
  })
  .superRefine((body, ctx) => {
    const last = body.messages.at(-1);
    if (last?.role !== 'user') {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: 'The last message must be a question.',
      });
    } else if (last.text.length > CHAT_MAX_QUESTION_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: `Keep questions under ${CHAT_MAX_QUESTION_CHARS} characters.`,
      });
    }
    if (body.messages.filter((m) => m.role === 'user').length > CHAT_MAX_TURNS) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: `This chat has reached ${CHAT_MAX_TURNS} questions: start a new one.`,
      });
    }
  });

export type ChatRequest = z.infer<typeof chatRequestSchema>;

/** What the chat endpoint streams, one JSON object per line. */
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; fallback: boolean }
  | { type: 'error'; message: string };

export interface ChatContext {
  storyId: string;
  input: SummaryInput;
  summaries: AiSummary[];
}

/** The story's context, or NotFoundError (checked before the response starts streaming). */
export async function loadChatContext(storyId: string): Promise<ChatContext> {
  const input = await loadSummaryInput(storyId);
  if (!input) throw new NotFoundError('Story not found');
  const { rows } = await getDb().execute<{ v: number }>(
    sql`select content_version as v from clusters where id = ${storyId}::uuid`,
  );
  const summaries = await cachedSummaries(storyId, Number(rows[0]?.v ?? 1));
  return { storyId, input, summaries };
}

/** When the model can't answer: what the coverage says, without an LLM. */
export function chatFallback(ctx: ChatContext): string {
  const intro = "The AI can't answer right now (it's busy or out of quota for today).";
  const tldr = ctx.summaries.find((s) => s.mode === 'tldr');
  if (tldr?.mode === 'tldr' && tldr.content.bullets.length > 0) {
    return [
      `${intro} The summary says:`,
      ...tldr.content.bullets.slice(0, 3).map((b) => `• ${b}`),
    ].join('\n');
  }
  return `${intro} The story in short: ${extractiveFallback(ctx.input)}`;
}

/**
 * Streams the answer to the last question. Before the first token, any failure becomes the
 * fallback answer; after it, an `error` event (the client keeps what arrived).
 */
export async function* answerChat(
  ctx: ChatContext,
  messages: readonly ChatMessage[],
  opts: { now?: Date; signal?: AbortSignal } = {},
): AsyncGenerator<ChatEvent> {
  const log = getLogger('chat');
  let sent = false;
  try {
    for await (const text of streamText({
      feature: 'chat',
      tier: 'fast',
      system: chatSystemPrompt(ctx.input, ctx.summaries),
      messages: [...messages],
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })) {
      if (!text) continue;
      sent = true;
      yield { type: 'delta', text };
    }
    if (!sent)
      throw new LLMUnavailableError('invalid_output', 'The model returned an empty answer');
    yield { type: 'done', fallback: false };
  } catch (err) {
    if (opts.signal?.aborted) return;
    if (err instanceof LLMUnavailableError)
      log.warn({ reason: err.reason, story: ctx.storyId }, err.message);
    else log.error({ err, story: ctx.storyId }, 'chat failed');
    if (sent) {
      yield { type: 'error', message: 'The answer was cut off. Ask again in a minute.' };
      return;
    }
    yield { type: 'delta', text: chatFallback(ctx) };
    yield { type: 'done', fallback: true };
  }
}
