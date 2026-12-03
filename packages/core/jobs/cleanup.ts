import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client';

/** How long data is kept (SPEC §12 for content and clusters; the rest keeps tables small). */
export const RETENTION_DAYS = {
  /** Extracted article text is only needed for clustering and fresh summaries. */
  contentText: 14,
  /** Clusters untouched this long go, unless shared, in a digest or used by a quiz. */
  clusters: 60,
  jobRuns: 30,
  sourceRuns: 30,
  topPicks: 30,
  trends: 7,
  entityCounts: 45,
  llmUsage: 180,
  rateLimits: 2,
} as const;

/** A `running` job row older than this never finished (Lambda timeout or crash). */
export const STALE_RUN_HOURS = 1;

export interface CleanupResult {
  contentCleared: number;
  clustersDeleted: number;
  articlesDeleted: number;
  staleRunsClosed: number;
  jobRunsDeleted: number;
  sourceRunsDeleted: number;
  topPicksDeleted: number;
  trendsDeleted: number;
  entityCountsDeleted: number;
  llmUsageDeleted: number;
  rateLimitsDeleted: number;
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** Daily pruning (SPEC §12): keeps the database small and job logs readable. */
export async function runCleanup(opts: { now?: Date } = {}): Promise<CleanupResult> {
  const db = getDb();
  const now = opts.now ?? new Date();
  const run = async (query: SQL) => (await db.execute(query)).rowCount ?? 0;
  const before = (days: number) => daysBefore(now, days).toISOString();

  const clustersDeleted = await run(sql`
    delete from clusters c
    where c.last_updated_at < ${before(RETENTION_DAYS.clusters)}
      and not exists (select 1 from shares s where s.cluster_id = c.id)
      and not exists (select 1 from digests d where c.id = any(d.cluster_ids))
      and not exists (
        select 1 from quizzes q, jsonb_array_elements(q.questions) e
        where e->>'clusterId' = c.id::text
      )`);

  // Articles of deleted clusters (cluster_id was set null), and ones that never clustered.
  const articlesDeleted = await run(sql`
    delete from articles
    where cluster_id is null and fetched_at < ${before(RETENTION_DAYS.clusters)}`);

  // After the deletes, so rows about to go aren't rewritten first.
  const contentCleared = await run(sql`
    update articles set content_text = null
    where content_text is not null and fetched_at < ${before(RETENTION_DAYS.contentText)}`);

  const staleRunsClosed = await run(sql`
    update job_runs
    set status = 'error', finished_at = ${now.toISOString()},
        error = 'No finish recorded: the run timed out or crashed'
    where status = 'running'
      and started_at < ${new Date(now.getTime() - STALE_RUN_HOURS * 3_600_000).toISOString()}`);

  const jobRunsDeleted = await run(
    sql`delete from job_runs where started_at < ${before(RETENTION_DAYS.jobRuns)}`,
  );
  const sourceRunsDeleted = await run(
    sql`delete from source_runs where started_at < ${before(RETENTION_DAYS.sourceRuns)}`,
  );
  const topPicksDeleted = await run(
    sql`delete from top_picks where snapshot_at < ${before(RETENTION_DAYS.topPicks)}`,
  );
  const trendsDeleted = await run(
    sql`delete from trends where computed_at < ${before(RETENTION_DAYS.trends)}`,
  );
  const entityCountsDeleted = await run(
    sql`delete from entity_counts where hour < ${before(RETENTION_DAYS.entityCounts)}`,
  );
  const llmUsageDeleted = await run(
    sql`delete from llm_usage where date < ${before(RETENTION_DAYS.llmUsage).slice(0, 10)}`,
  );
  const rateLimitsDeleted = await run(
    sql`delete from rate_limits where window_start < ${before(RETENTION_DAYS.rateLimits)}`,
  );

  return {
    contentCleared,
    clustersDeleted,
    articlesDeleted,
    staleRunsClosed,
    jobRunsDeleted,
    sourceRunsDeleted,
    topPicksDeleted,
    trendsDeleted,
    entityCountsDeleted,
    llmUsageDeleted,
    rateLimitsDeleted,
  };
}
