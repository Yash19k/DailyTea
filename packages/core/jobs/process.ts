import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { articles, type NewArticle } from '../db/schema';
import { clusterArticle } from '../pipeline/cluster';
import { embedArticles } from '../pipeline/embed';
import { extractArticle } from '../pipeline/extract';
import type { ContentStatus } from '../shared/domain';
import { truncateChars } from '../shared/format';
import { mapLimit } from '../util/concurrency';
import { errorSummary } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * processWorker (SPEC §13.1): extract → embed → cluster for new articles. Extraction and
 * embedding degrade per article (failed/blocked/paywalled status, null vector); only a
 * clustering error leaves an article unprocessed for a retry (≤3 attempts).
 */

export const MAX_PROCESS_ATTEMPTS = 3;
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

export interface ProcessStats {
  articles: number;
  extracted: Partial<Record<ContentStatus, number>>;
  embedded: number;
  embedSkipped?: string;
  created: number;
  joined: number;
  failed: number;
}

export async function processArticles(
  opts: { ids?: number[]; limit?: number; now?: Date; extractConcurrency?: number } = {},
): Promise<ProcessStats> {
  const db = getDb();
  const log = getLogger('process');
  const now = opts.now ?? new Date();
  const stats: ProcessStats = {
    articles: 0,
    extracted: {},
    embedded: 0,
    created: 0,
    joined: 0,
    failed: 0,
  };

  const rows = await db
    .select({
      id: articles.id,
      url: articles.url,
      title: articles.title,
      excerpt: articles.excerpt,
      imageUrl: articles.imageUrl,
      lang: articles.lang,
      contentText: articles.contentText,
      contentStatus: articles.contentStatus,
      hasEmbedding: sql<boolean>`${articles.embedding} is not null`,
      publishedAt: articles.publishedAt,
      fetchedAt: articles.fetchedAt,
    })
    .from(articles)
    .where(
      and(
        isNull(articles.processedAt),
        lt(articles.processAttempts, MAX_PROCESS_ATTEMPTS),
        opts.ids ? inArray(articles.id, opts.ids) : undefined,
      ),
    )
    .orderBy(asc(articles.fetchedAt))
    .limit(opts.limit ?? 200);
  stats.articles = rows.length;
  if (rows.length === 0) return stats;

  // 1. Extract (internal text; also fills a missing excerpt/image/lang).
  await mapLimit(
    rows.filter((r) => r.contentStatus === 'pending'),
    opts.extractConcurrency ?? 4,
    async (r) => {
      const x = await extractArticle(r.url);
      const update: Partial<NewArticle> = { contentStatus: x.status };
      if (x.text) {
        update.contentText = x.text;
        update.contentHash = sha1(x.text);
      }
      if (!r.excerpt) {
        const excerpt =
          x.excerpt ?? (x.text ? truncateChars(x.text.replace(/\s+/g, ' '), 300) : null);
        if (excerpt) update.excerpt = excerpt;
      }
      if (!r.imageUrl && x.imageUrl) update.imageUrl = x.imageUrl;
      if (!r.lang && x.lang) update.lang = x.lang;
      await db.update(articles).set(update).where(eq(articles.id, r.id));
      Object.assign(r, {
        contentStatus: x.status,
        contentText: x.text ?? r.contentText,
        excerpt: update.excerpt ?? r.excerpt,
      });
      stats.extracted[x.status] = (stats.extracted[x.status] ?? 0) + 1;
      if (x.status !== 'ok')
        log.debug({ id: r.id, status: x.status, reason: x.reason }, 'extraction');
    },
  );

  // 2. Embed (batched; null vectors → lexical clustering).
  const toEmbed = rows.filter((r) => !r.hasEmbedding);
  if (toEmbed.length) {
    const { byId, outcome } = await embedArticles(toEmbed, now);
    for (const [id, vector] of byId) {
      if (!vector) continue;
      await db.update(articles).set({ embedding: vector }).where(eq(articles.id, id));
      stats.embedded++;
    }
    if (outcome.reason) stats.embedSkipped = outcome.reason;
  }

  // 3. Cluster, oldest first so the earliest report seeds each story.
  const ordered = [...rows].sort(
    (a, b) => (a.publishedAt ?? a.fetchedAt).getTime() - (b.publishedAt ?? b.fetchedAt).getTime(),
  );
  for (const r of ordered) {
    try {
      const out = await clusterArticle(r.id, { now });
      if (out.action === 'created') stats.created++;
      else if (out.action === 'joined') stats.joined++;
      await db.update(articles).set({ processedAt: now }).where(eq(articles.id, r.id));
    } catch (err) {
      stats.failed++;
      log.warn({ id: r.id, err: errorSummary(err) }, 'clustering failed');
      await db
        .update(articles)
        .set({ processAttempts: sql`${articles.processAttempts} + 1` })
        .where(eq(articles.id, r.id));
    }
  }
  return stats;
}

/**
 * Unprocessed articles that should have been processed by now: their ProcessQueue message
 * failed or was lost. `minAgeMinutes` must exceed the queue's visibility timeout, or a
 * message still in flight gets processed twice. The ingest dispatcher re-queues these.
 */
export async function selectStaleUnprocessed(
  opts: { now?: Date; minAgeMinutes?: number; limit?: number } = {},
): Promise<number[]> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.minAgeMinutes ?? 60) * 60_000);
  const rows = await getDb()
    .select({ id: articles.id })
    .from(articles)
    .where(
      and(
        isNull(articles.processedAt),
        lt(articles.processAttempts, MAX_PROCESS_ATTEMPTS),
        lt(articles.fetchedAt, cutoff),
      ),
    )
    .orderBy(asc(articles.fetchedAt))
    .limit(opts.limit ?? 200);
  return rows.map((r) => r.id);
}

/** Processes until nothing is left (local runs / backfills). */
export async function processAll(opts: { now?: Date; batch?: number } = {}): Promise<ProcessStats> {
  const total: ProcessStats = {
    articles: 0,
    extracted: {},
    embedded: 0,
    created: 0,
    joined: 0,
    failed: 0,
  };
  for (;;) {
    const s = await processArticles({ limit: opts.batch ?? 200, now: opts.now });
    total.articles += s.articles;
    total.embedded += s.embedded;
    total.created += s.created;
    total.joined += s.joined;
    total.failed += s.failed;
    if (s.embedSkipped) total.embedSkipped = s.embedSkipped;
    for (const [k, v] of Object.entries(s.extracted)) {
      total.extracted[k as ContentStatus] = (total.extracted[k as ContentStatus] ?? 0) + v;
    }
    // Stop when the batch wasn't full or nothing progressed (only failures left).
    if (s.articles < (opts.batch ?? 200) || s.created + s.joined === 0) break;
  }
  return total;
}
