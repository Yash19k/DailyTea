import { describe, expect, it } from 'vitest';
import { cleanHook, sharePrompt, ShareResponseSchema } from './share';

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i + 1}`).join(' ');
/** 👩‍💻 (a ZWJ sequence) and 🇮🇳 (regional indicators), built from code points. */
const CODER = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb);
const INDIA_FLAG = String.fromCodePoint(0x1f1ee, 0x1f1f3);

describe('cleanHook', () => {
  it('removes emojis and WhatsApp formatting characters', () => {
    expect(cleanHook(`🚀 *Huge* drop: _open_ weights for all ${INDIA_FLAG} ${CODER}`)).toBe(
      'Huge drop: open weights for all',
    );
  });

  it('keeps at most 14 words', () => {
    expect(cleanHook(words(20))).toBe(`${words(14)}…`);
    expect(cleanHook(words(14))).toBe(words(14));
  });

  it('returns null when nothing is left', () => {
    expect(cleanHook(' 🔥 ')).toBeNull();
    expect(cleanHook('')).toBeNull();
  });

  it('returns null when it only rephrases the headline', () => {
    const headline = 'Amazon releases its first open-weight model, Ergo';
    expect(cleanHook('Amazon releases Ergo, its first open-weight model.', headline)).toBeNull();
    expect(cleanHook('1.1 trillion parameters, and it runs on Trainium3', headline)).toBe(
      '1.1 trillion parameters, and it runs on Trainium3',
    );
  });
});

describe('ShareResponseSchema', () => {
  it('accepts numeric ids and fills in the optional fields', () => {
    expect(
      ShareResponseSchema.parse([{ id: 3, novelty: 7, impact: 6, talkability: 8, relevance: 9 }]),
    ).toEqual([
      { id: '3', novelty: 7, impact: 6, talkability: 8, relevance: 9, hook: '', skip_reason: null },
    ]);
  });

  it('rejects scores outside 0–10', () => {
    expect(() =>
      ShareResponseSchema.parse([
        { id: '1', novelty: 11, impact: 0, talkability: 0, relevance: 0 },
      ]),
    ).toThrow();
  });
});

describe('sharePrompt', () => {
  it('sends the batch as JSON', () => {
    const prompt = sharePrompt([
      { id: '1', title: 'T', category: 'Research', sources: 2, excerpt: 'E' },
    ]);
    expect(prompt).toContain(
      '<items>\n[{"id":"1","title":"T","category":"Research","sources":2,"excerpt":"E"}]\n</items>',
    );
    // The hook is shown under the headline: it must add to it.
    expect(prompt).toContain("don't rephrase the headline");
  });
});
