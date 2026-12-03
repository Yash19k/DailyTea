import { z } from 'zod';
import type { FeedSort } from '../shared';
import { ValidationError } from '../util/errors';

/**
 * Keyset cursors for the feed: the last row's sort key plus its id, base64url-encoded JSON.
 * Hot scores move every rank run, so a page boundary can shift between requests; clients
 * de-duplicate by id.
 */
export type FeedCursor =
  | { sort: 'hot'; score: number; id: string }
  | { sort: 'new'; at: string; id: string }
  | { sort: 'covered'; sources: number; score: number; id: string };

const uuid = z.uuid();
const cursorSchema = z.discriminatedUnion('sort', [
  z.object({ sort: z.literal('hot'), score: z.number(), id: uuid }),
  z.object({ sort: z.literal('new'), at: z.iso.datetime({ offset: true }), id: uuid }),
  z.object({
    sort: z.literal('covered'),
    sources: z.number().int().nonnegative(),
    score: z.number(),
    id: uuid,
  }),
]);

export function encodeCursor(cursor: FeedCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** Parses a cursor for `sort`; anything else is a 400. */
export function decodeCursor(raw: string, sort: FeedSort): FeedCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new ValidationError('Invalid cursor');
  }
  const res = cursorSchema.safeParse(parsed);
  if (!res.success || res.data.sort !== sort) throw new ValidationError('Invalid cursor');
  return res.data;
}
