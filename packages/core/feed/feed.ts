import { and, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  categoryFromSlug,
  defaultWindowFor,
  FEED_ENTITY_MAX,
  FEED_PAGE_SIZE,
  FEED_QUERY_MAX,
  FEED_SORTS,
  FEED_WINDOW_HOURS,
  FEED_WINDOWS,
  type FeedFilters,
  type FeedPage,
  type FeedSort,
} from '../shared';
import { ValidationError } from '../util/errors';
import { selectCards, STORY_AT, toCard, type CardRow } from './cards';
import { decodeCursor, encodeCursor, type FeedCursor } from './cursor';

const HOUR_MS = 3_600_000;
export const FEED_MAX_LIMIT = 50;

/** Strict validation of `GET /api/feed` query parameters (the pages parse leniently). */
export const feedQuerySchema = z.object({
  category: z
    .string()
    .trim()
    .optional()
    .refine((s) => !s || s === 'all' || categoryFromSlug(s) !== undefined, 'Unknown category'),
  window: z.enum(FEED_WINDOWS).optional(),
  sort: z.enum(FEED_SORTS).default('hot'),
  cursor: z.string().max(400).optional(),
  q: z.string().trim().max(FEED_QUERY_MAX).optional(),
  entity: z.string().trim().max(FEED_ENTITY_MAX).optional(),
  limit: z.coerce.number().int().min(1).max(FEED_MAX_LIMIT).default(FEED_PAGE_SIZE),
});
export type FeedQuery = z.infer<typeof feedQuerySchema>;

/** Validated query → filters + paging (throws ValidationError → 400). */
export function feedRequest(params: Record<string, string>): {
  filters: FeedFilters;
  cursor?: string;
  limit: number;
} {
  const res = feedQuerySchema.safeParse(params);
  if (!res.success) {
    throw new ValidationError(res.error.issues[0]?.message ?? 'Invalid query', res.error.issues);
  }
  const { category, window, sort, cursor, q, entity, limit } = res.data;
  return {
    filters: {
      ...(category && category !== 'all' ? { category } : {}),
      window: window ?? defaultWindowFor(q || undefined),
      sort,
      ...(q ? { q } : {}),
      ...(entity ? { entity } : {}),
    },
    ...(cursor ? { cursor } : {}),
    limit,
  };
}

const ORDER: Record<FeedSort, SQL> = {
  hot: sql`c.hot_score desc, c.id desc`,
  new: sql`${STORY_AT} desc, c.id desc`,
  covered: sql`c.source_count desc, c.hot_score desc, c.id desc`,
};

function afterCursor(cursor: FeedCursor): SQL {
  switch (cursor.sort) {
    case 'hot':
      return sql`(c.hot_score, c.id) < (${cursor.score}::float8, ${cursor.id}::uuid)`;
    case 'new':
      return sql`(${STORY_AT}, c.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`;
    case 'covered':
      return sql`(c.source_count, c.hot_score, c.id) <
        (${cursor.sources}::int, ${cursor.score}::float8, ${cursor.id}::uuid)`;
  }
}

function cursorAfter(sort: FeedSort, row: CardRow): FeedCursor {
  const at = row.story_at instanceof Date ? row.story_at : new Date(row.story_at);
  switch (sort) {
    case 'hot':
      return { sort, score: row.hot_score, id: row.id };
    case 'new':
      return { sort, at: at.toISOString(), id: row.id };
    case 'covered':
      return { sort, sources: row.source_count, score: row.hot_score, id: row.id };
  }
}

/** Tech-relevant stories that broke inside the window, filtered and sorted. */
export async function getFeed(
  filters: FeedFilters,
  opts: { cursor?: string; limit?: number; now?: Date } = {},
): Promise<FeedPage> {
  const now = opts.now ?? new Date();
  const limit = Math.min(opts.limit ?? FEED_PAGE_SIZE, FEED_MAX_LIMIT);
  const since = new Date(now.getTime() - FEED_WINDOW_HOURS[filters.window] * HOUR_MS);
  const category = filters.category ? categoryFromSlug(filters.category) : undefined;

  const where = and(
    sql`c.is_tech_relevant`,
    // story_at ≤ first_seen_at, so this indexable bound only narrows the scan.
    sql`c.first_seen_at >= ${since}`,
    sql`${STORY_AT} >= ${since}`,
    category ? sql`c.category = ${category}` : undefined,
    filters.q ? sql`c.search_tsv @@ websearch_to_tsquery('english', ${filters.q})` : undefined,
    // Case-insensitive: the trend radar counts "OpenAI" and "openai" as one entity.
    filters.entity
      ? sql`exists (select 1 from unnest(c.entities) e
                    where lower(btrim(e)) = lower(btrim(${filters.entity})))`
      : undefined,
    opts.cursor ? afterCursor(decodeCursor(opts.cursor, filters.sort)) : undefined,
  )!;

  const rows = await selectCards({ where, order: ORDER[filters.sort], limit: limit + 1 });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toCard),
    nextCursor: rows.length > limit && last ? encodeCursor(cursorAfter(filters.sort, last)) : null,
  };
}
