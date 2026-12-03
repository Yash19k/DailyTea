import { extractEntities, titleTokens } from '../pipeline/lexical';
import { isCategory } from '../shared/categories';
import type { EmbeddingProvider, LLMProvider, ProviderRequest, ProviderResponse } from './types';

/**
 * Deterministic offline provider (LLM_PROVIDER=mock / EMBEDDING_PROVIDER=mock): used by
 * unit tests, Playwright e2e and keyless local runs. Embeddings are hashed bag-of-words
 * vectors, so headlines sharing words are close; JSON replies come from per-feature
 * responders that tests can override.
 */

export type MockResponder = (req: ProviderRequest) => unknown;

const responders = new Map<string, MockResponder>();

/** Override (or with `null`, reset) the reply for a feature. Returns the previous one. */
export function setMockResponder(
  feature: string,
  fn: MockResponder | null,
): MockResponder | undefined {
  const prev = responders.get(feature);
  if (fn) responders.set(feature, fn);
  else responders.delete(feature);
  return prev;
}

/** Items the prompt carries between <items> and </items> (JSON array), if any. */
export function itemsFromPrompt(req: ProviderRequest): Array<Record<string, unknown>> {
  const last = [...req.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  const m = /<items>\s*([\s\S]*?)\s*<\/items>/.exec(last);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]!);
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

const lastUserText = (req: ProviderRequest): string =>
  [...req.messages].reverse().find((m) => m.role === 'user')?.text ?? '';

/** Deterministic summaries built from the story title (`<mode>` and `Story:` lines). */
function mockSummary(req: ProviderRequest): unknown {
  const text = lastUserText(req);
  const mode = /<mode>(\w+)<\/mode>/.exec(text)?.[1] ?? 'tldr';
  const title = /^Story: (.*)$/m.exec(text)?.[1]?.trim() ?? 'This story';
  const term = title
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((w) => w.length >= 4)
    .sort((a, b) => b.length - a.length)[0];
  switch (mode) {
    case 'simple':
      return { text: `${title}. This is a mock explanation for tests and keyless runs.` };
    case 'why':
      return {
        industry: 'Mock: why it matters for the industry.',
        developers: 'Mock: why it matters for developers and students.',
        watch_next: 'Mock: what to watch next.',
      };
    case 'terms':
      return {
        terms: term ? [{ term, definition: 'A word from the headline (mock definition).' }] : [],
      };
    case 'whatsapp':
      return { lines: [title, 'A mock blurb line for tests.'] };
    default:
      return {
        bullets: [`${title}.`, 'Mock bullet two for tests.', 'Mock bullet three for tests.'],
        bottom_line: 'Mock bottom line.',
      };
  }
}

const DEFAULTS: Record<string, MockResponder> = {
  classify: (req) =>
    itemsFromPrompt(req).map((item) => ({
      id: String(item.id),
      category: isCategory(item.default_category) ? item.default_category : 'AI & LLMs',
      tags: [],
      entities: extractEntities(`${String(item.title ?? '')} ${String(item.excerpt ?? '')}`),
      is_tech_relevant: true,
      is_promotional: false,
      low_signal: false,
    })),
  summary: mockSummary,
  share: (req) =>
    itemsFromPrompt(req).map((item) => ({
      id: String(item.id),
      novelty: 7,
      impact: 6,
      talkability: 7,
      relevance: 8,
      hook: String(item.title ?? '')
        .split(/\s+/)
        .slice(0, 10)
        .join(' '),
      skip_reason: null,
    })),
};

const approxTokens = (text: string) => Math.ceil(text.length / 4);

export function createMockProvider(): LLMProvider {
  const generate = async (req: ProviderRequest): Promise<ProviderResponse> => {
    const responder = responders.get(req.feature) ?? DEFAULTS[req.feature];
    const out = responder ? responder(req) : req.jsonSchema ? {} : 'Mock response.';
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    const input = [req.system ?? '', ...req.messages.map((m) => m.text)].join('\n');
    return {
      text,
      inputTokens: approxTokens(input),
      outputTokens: approxTokens(text),
      finishReason: 'STOP',
    };
  };
  return {
    name: 'mock',
    model: (tier) => `mock-${tier}`,
    thinking: () => undefined,
    generate,
    async *stream(req) {
      const { text } = await generate(req);
      for (const piece of text.split(/(?<=\s)/)) yield piece;
    },
  };
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** L2-normalized hashed bag-of-words vector (never all zeros). */
export function mockEmbedding(text: string, dims = 768): number[] {
  const v = new Array<number>(dims).fill(0);
  for (const token of titleTokens(text)) {
    const h = fnv1a(token);
    v[h % dims]! += 1;
    v[(h >>> 11) % dims]! += 0.5;
  }
  v[dims - 1]! += 0.01; // keeps empty texts from producing a zero vector (cosine → NaN)
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

export function createMockEmbedder(dims = 768): EmbeddingProvider {
  return {
    name: 'mock',
    model: 'mock-embedding',
    dimensions: dims,
    maxBatch: 64,
    async embed(texts) {
      return {
        vectors: texts.map((t) => mockEmbedding(t, dims)),
        inputTokens: texts.reduce((n, t) => n + approxTokens(t), 0),
      };
    },
  };
}
