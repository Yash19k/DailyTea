import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { extractJson, parseJsonReply, toProviderSchema } from './json';
import { ClassifyResponseSchema } from './prompts/classify';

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
});
