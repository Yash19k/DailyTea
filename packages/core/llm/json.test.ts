import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { extractJson, parseJsonReply, toProviderSchema } from './json';
import { ClassifyResponseSchema } from './prompts/classify';
import { quizReplySchema } from './prompts/quiz';
import { ShareResponseSchema } from './prompts/share';
import { SUMMARY_SCHEMAS } from './prompts/summary';

describe('extractJson', () => {
  it('parses plain JSON, fenced JSON and JSON wrapped in prose', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n[1, 2]\n```')).toEqual([1, 2]);
    expect(extractJson('```\n{"b": true}\n```')).toEqual({ b: true });
    expect(extractJson('Sure! Here it is: {"c": "x"} Hope that helps.')).toEqual({ c: 'x' });
  });

  it('throws when there is no JSON value', () => {
    expect(() => extractJson('I cannot help with that.')).toThrow(SyntaxError);
    expect(() => extractJson('{"unterminated": ')).toThrow();
  });
});

describe('parseJsonReply', () => {
  const Schema = z.object({ id: z.string(), tags: z.array(z.string()).default([]) });

  it('returns validated data with defaults applied', () => {
    expect(parseJsonReply('{"id":"1"}', Schema)).toEqual({ ok: true, data: { id: '1', tags: [] } });
  });

  it('reports schema mismatches and invalid JSON without throwing', () => {
    const wrong = parseJsonReply('{"id": 7}', Schema);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error).toContain('id');
    const garbage = parseJsonReply('no json here', Schema);
    expect(garbage).toMatchObject({ ok: false });
    if (!garbage.ok) expect(garbage.error).toMatch(/^invalid JSON/);
  });
});

describe('toProviderSchema', () => {
  it('keeps only widely supported keywords', () => {
    const schema = toProviderSchema(ClassifyResponseSchema);
    const json = JSON.stringify(schema);
    expect(schema.type).toBe('array');
    expect(json).not.toContain('$schema');
    expect(json).not.toContain('additionalProperties');
    const items = schema.items as {
      properties: Record<string, { enum?: string[] }>;
      required: string[];
    };
    expect(items.properties.category!.enum).toContain('AI & LLMs');
    expect(items.required).toContain('is_tech_relevant');
  });

  it('turns const into a one-value enum', () => {
    expect(toProviderSchema(z.object({ kind: z.literal('x') }))).toMatchObject({
      properties: { kind: { enum: ['x'] } },
    });
  });

  it('never nests array length limits (Gemini: "too many states for serving")', () => {
    const schema = toProviderSchema(quizReplySchema) as {
      properties: { questions: { maxItems?: number; items: { properties: { options: unknown } } } };
    };
    // The outer ≤ 20 goes (zod still checks it); exactly 4 options stays.
    expect(schema.properties.questions.maxItems).toBeUndefined();
    expect(schema.properties.questions.items.properties.options).toMatchObject({
      minItems: 4,
      maxItems: 4,
    });
    // A lone limited array keeps its limits.
    expect(toProviderSchema(z.array(z.string()).max(3))).toMatchObject({ maxItems: 3 });
  });

  it('holds for every reply schema the jobs send', () => {
    // The most length-limited arrays on any path from the root.
    const limitedDepth = (node: unknown): number => {
      if (Array.isArray(node)) return Math.max(0, ...node.map(limitedDepth));
      if (!node || typeof node !== 'object') return 0;
      const n = node as Record<string, unknown>;
      const here = n.minItems !== undefined || n.maxItems !== undefined ? 1 : 0;
      return here + Math.max(0, ...Object.values(n).map(limitedDepth));
    };
    for (const schema of [
      ClassifyResponseSchema,
      quizReplySchema,
      ShareResponseSchema,
      ...Object.values(SUMMARY_SCHEMAS),
    ]) {
      expect(limitedDepth(toProviderSchema(schema))).toBeLessThanOrEqual(1);
    }
  });
});
