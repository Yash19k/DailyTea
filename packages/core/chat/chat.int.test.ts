import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { llmUsage, summaries, type Source } from '../db/schema';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { setMockResponder } from '../llm/mock';
import { resetDb } from '../test/db';
import { addArticle, addSource, addStory } from '../test/fixtures';
import { NotFoundError } from '../util/errors';
import { answerChat, chatRequestSchema, loadChatContext, type ChatEvent } from './index';

const NOW = new Date('2026-12-03T06:30:00Z');
let source: Source;

async function collect(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

const text = (events: ChatEvent[]) =>
  events.flatMap((e) => (e.type === 'delta' ? [e.text] : [])).join('');

async function seedStory() {
  const story = await addStory(source, 'Gemini 4 ships with a 2M context window', {
    now: NOW,
    article: {
      outlet: 'The Verge',
      contentStatus: 'ok',
      contentText:
        'Google released Gemini 4 today. It supports a 2 million token context window. Pricing starts at $2 per million tokens.',
    },
  });
  await addArticle(source, {
    title: 'Google’s Gemini 4 is here',
    clusterId: story.id,
    outlet: 'TechCrunch',
    outletDomain: 'techcrunch.com',
  });
  await getDb()
    .insert(summaries)
    .values({
      clusterId: story.id,
      mode: 'tldr',
      contentVersion: 1,
      model: 'mock-fast',
      content: {
        basis: 'articles',
        data: {
          bullets: ['Gemini 4 is out', 'It reads 2M tokens at once'],
          bottomLine: 'Big context.',
        },
      },
    });
  return story;
}

beforeEach(async () => {
  await resetDb();
  source = await addSource({ slug: 'wire' });
});
afterEach(() => {
  resetLLMProviders();
  setMockResponder('chat', null);
});
afterAll(closeDb);

describe('chatRequestSchema', () => {
  it('needs a question last, at most 6 questions and short questions', () => {
    const q = (text: string) => ({ role: 'user' as const, text });
    const a = (text: string) => ({ role: 'assistant' as const, text });
    expect(chatRequestSchema.safeParse({ messages: [q('What is new?')] }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ messages: [q('Hi'), a('Hello')] }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ messages: [q('x'.repeat(501))] }).success).toBe(false);
    const six = [
      q('1'),
      a('1'),
      q('2'),
      a('2'),
      q('3'),
      a('3'),
      q('4'),
      a('4'),
      q('5'),
      a('5'),
      q('6'),
    ];
    expect(chatRequestSchema.safeParse({ messages: six }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ messages: [...six, a('6'), q('7')] }).success).toBe(false);
  });
});

describe('answerChat', () => {
  it('streams an answer grounded in the story context', async () => {
    const story = await seedStory();
    let system = '';
    setMockResponder('chat', (req) => {
      system = req.system ?? '';
      return 'It supports 2 million tokens (per The Verge).';
    });
    const ctx = await loadChatContext(story.id);
    const events = await collect(
      answerChat(ctx, [{ role: 'user', text: 'How big is the context window?' }], { now: NOW }),
    );
    expect(text(events)).toBe('It supports 2 million tokens (per The Verge).');
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(1); // streamed
    expect(events.at(-1)).toEqual({ type: 'done', fallback: false });
    // The context: article text, every outlet's headline and the cached TL;DR.
    expect(system).toContain('2 million token context window');
    expect(system).toContain('TechCrunch: Google’s Gemini 4 is here');
    expect(system).toContain('- It reads 2M tokens at once');
    const [usage] = await getDb().select().from(llmUsage);
    expect(usage).toMatchObject({ feature: 'chat', calls: 1 });
  });

  it('falls back to the summary when no model is available', async () => {
    const story = await seedStory();
    setLLMProvidersForTesting({ llm: null });
    const ctx = await loadChatContext(story.id);
    const events = await collect(answerChat(ctx, [{ role: 'user', text: 'Price?' }], { now: NOW }));
    expect(text(events)).toMatch(/can't answer right now[\s\S]*• Gemini 4 is out/);
    expect(events.at(-1)).toEqual({ type: 'done', fallback: true });
  });

  it('rejects unknown stories before streaming', async () => {
    await expect(loadChatContext('00000000-0000-4000-8000-000000000042')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
