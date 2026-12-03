import { z } from 'zod';
import { errorMessage } from '../util/errors';

/**
 * JSON plumbing shared by every provider: zod schema → conservative JSON Schema for the
 * request, and model reply → validated data (tolerating ```json fences and stray prose).
 */

// Keywords every provider's structured-output mode accepts. Everything else (patterns,
// string lengths, additionalProperties, $schema…) is dropped from the request and still
// enforced by zod on the reply.
const KEEP = new Set([
  'type',
  'properties',
  'required',
  'items',
  'enum',
  'description',
  'anyOf',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'title',
]);

function sanitize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitize);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'const') out.enum = [value];
    else if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, sanitize(v)]),
      );
    } else if (KEEP.has(key)) out[key] = sanitize(value);
  }
  // Gemini refuses nested array length limits ("The specified schema produces a constraint
  // that has too many states for serving": the quiz's ≤ 20 questions × exactly 4 options).
  // Keep the innermost limits, which shape each item; zod still checks the outer ones.
  if (out.type === 'array' && hasLengthLimits(out.items)) {
    delete out.minItems;
    delete out.maxItems;
  }
  return out;
}

function hasLengthLimits(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasLengthLimits);
  if (!node || typeof node !== 'object') return false;
  const n = node as Record<string, unknown>;
  if (n.minItems !== undefined || n.maxItems !== undefined) return true;
  return Object.values(n).some(hasLengthLimits);
}

/** JSON Schema for a zod schema, restricted to widely supported keywords. */
export function toProviderSchema(schema: z.ZodType): Record<string, unknown> {
  const full = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    unrepresentable: 'any',
    io: 'output',
  });
  return sanitize(full) as Record<string, unknown>;
}

/** Pulls the JSON value out of a model reply. Throws SyntaxError when there is none. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fence ? fence[1]! : trimmed).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[[{]/);
    const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new SyntaxError('no JSON value found in model output');
  }
}

export type JsonParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseJsonReply<T>(text: string, schema: z.ZodType<T>): JsonParseResult<T> {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (err) {
    return { ok: false, error: `invalid JSON: ${errorMessage(err)}` };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, error: z.prettifyError(parsed.error).slice(0, 800) };
}
