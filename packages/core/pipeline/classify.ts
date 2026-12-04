import { and, desc, eq, gt, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { articles, clusters, sources } from '../db/schema';
import { generateJson, llmAvailable } from '../llm/client';
import {
  CLASSIFY_BATCH_SIZE,
  CLASSIFY_SYSTEM,
  classifyPrompt,
  ClassifyResponseSchema,
  type ClassifyInput,
} from '../llm/prompts/classify';
import { truncateChars } from '../shared/format';
import { LLMUnavailableError } from '../util/errors';
import { getLogger } from '../util/logger';
import { normalizeEntities } from './lexical';

/**
 * Batched cluster classification (SPEC §5.5). Up to 20 unclassified clusters per call;
 * one JSON retry happens inside generateJson. A batch that still fails is deferred
 * (classify_attempts + 1) for the next run; after 3 attempts a cluster keeps its source
 * default category and heuristic entities. Without an LLM this is a no-op.
 */

export const MAX_CLASSIFY_ATTEMPTS = 3;
const CLASSIFY_WINDOW_DAYS = 7;

export interface ClassifyStats {
  batches: number;
  classified: number;
  deferred: number;
  hidden: number;
  skipped?: string;
  stoppedReason?: string;
}

async function buildInputs(
  batch: Array<{
    id: string;
    title: string;
    category: string;
    representativeArticleId: number | null;
  }>,
): Promise<ClassifyInput[]> {
  const db = getDb();
  const repIds = batch.map((c) => c.representativeArticleId).filter((x): x is number => x !== null);
  const reps = repIds.length
    ? await db
        .select({
          id: articles.id,
          excerpt: articles.excerpt,
          content: sql<string | null>`left(${articles.contentText}, 400)`,
        })
        .from(articles)
        .where(inArray(articles.id, repIds))
    : [];
  const repById = new Map(reps.map((r) => [r.id, r]));
  const outletRows = await db
    .selectDistinct({
      clusterId: articles.clusterId,
      outlet: sql<string>`coalesce(${articles.outlet}, ${sources.name})`,
    })
    .from(articles)
    .innerJoin(sources, eq(articles.sourceId, sources.id))
    .where(
      inArray(
        articles.clusterId,
        batch.map((c) => c.id),
      ),
    );
  const outlets = new Map<string, string[]>();
  for (const r of outletRows) {
    if (!r.clusterId) continue;
    const list = outlets.get(r.clusterId) ?? [];
    if (list.length < 6) list.push(r.outlet);
    outlets.set(r.clusterId, list);
  }
  return batch.map((c, i) => {
    const rep = c.representativeArticleId ? repById.get(c.representativeArticleId) : undefined;
    const excerpt = rep?.excerpt || rep?.content || '';
    return {
      id: String(i + 1),
      title: c.title,
      excerpt: truncateChars(excerpt.replace(/\s+/g, ' '), 300),
      sources: outlets.get(c.id) ?? [],
      default_category: c.category,
    };
  });
}

export async function classifyPending(
  opts: { maxBatches?: number; batchSize?: number; now?: Date } = {},
): Promise<ClassifyStats> {
  const stats: ClassifyStats = { batches: 0, classified: 0, deferred: 0, hidden: 0 };
  if (!llmAvailable()) return { ...stats, skipped: 'no LLM provider configured' };
  const db = getDb();
  const log = getLogger('classify');
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - CLASSIFY_WINDOW_DAYS * 86_400_000);
  const size = Math.min(opts.batchSize ?? CLASSIFY_BATCH_SIZE, CLASSIFY_BATCH_SIZE);
  const seen: string[] = [];

  for (let b = 0; b < (opts.maxBatches ?? 5); b++) {
    const batch = await db
      .select({
        id: clusters.id,
        title: clusters.title,
        category: clusters.category,
        representativeArticleId: clusters.representativeArticleId,
      })
      .from(clusters)
      .where(
        and(
          isNull(clusters.classifiedAt),
          lt(clusters.classifyAttempts, MAX_CLASSIFY_ATTEMPTS),
          gt(clusters.lastUpdatedAt, since),
          seen.length ? notInArray(clusters.id, seen) : undefined,
        ),
      )
      .orderBy(desc(clusters.sourceCount), desc(clusters.lastUpdatedAt))
      .limit(size);
    if (batch.length === 0) break;
    seen.push(...batch.map((c) => c.id));
    stats.batches++;

    const inputs = await buildInputs(batch);
    const defer = async (ids: string[]) => {
      if (!ids.length) return;
      await db
        .update(clusters)
        .set({ classifyAttempts: sql`${clusters.classifyAttempts} + 1` })
        .where(inArray(clusters.id, ids));
      stats.deferred += ids.length;
    };

    let results;
    try {
      ({ data: results } = await generateJson({
        feature: 'classify',
        tier: 'fast',
        system: CLASSIFY_SYSTEM,
        prompt: classifyPrompt(inputs),
        schema: ClassifyResponseSchema,
        maxOutputTokens: 4_096,
        now,
      }));
    } catch (err) {
      if (!(err instanceof LLMUnavailableError)) throw err;
      if (err.reason === 'invalid_output') {
        log.warn({ batch: batch.length, err: err.message }, 'classification batch deferred');
        await defer(batch.map((c) => c.id));
        continue;
      }
      stats.stoppedReason = err.reason; // no provider / caps / quota / outage: try next run
      log.warn({ reason: err.reason, err: err.message }, 'classification stopped');
      break;
    }

    const done = new Set<string>();
    for (const item of results) {
      const cluster = batch[Number(item.id) - 1];
      if (!cluster || done.has(cluster.id)) continue;
      done.add(cluster.id);
      const entities = normalizeEntities(item.entities, 8);
      const tags = [...new Set(item.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(
        0,
        3,
      );
      await db
        .update(clusters)
        .set({
          category: item.category,
          tags,
          entities,
          isTechRelevant: item.is_tech_relevant,
          isPromotional: item.is_promotional,
          lowSignal: item.low_signal,
          importance: item.importance,
          classifiedAt: now,
          searchText: sql`left(concat_ws(' ', ${clusters.searchText}, ${entities.join(' ')}::text), 4000)`,
        })
        .where(eq(clusters.id, cluster.id));
      stats.classified++;
      if (!item.is_tech_relevant) stats.hidden++;
    }
    await defer(batch.filter((c) => !done.has(c.id)).map((c) => c.id));
  }
  return stats;
}
