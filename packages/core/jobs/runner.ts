import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import { getDb } from '../db/client';
import { jobRuns } from '../db/schema';
import { errorSummary } from '../util/errors';
import { getLogger } from '../util/logger';

export interface JobContext {
  job: string;
  runId: number;
  now: Date;
  log: Logger;
}

export type JobStats = Record<string, unknown>;

const asStats = (value: unknown): JobStats =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JobStats)
    : { result: value ?? null };

/**
 * Runs a job and records it in `job_runs` (status, stats, error). Errors are recorded
 * and re-thrown so Lambda reports a function error (feeds the CloudWatch alarm).
 * `opts.stats` picks what gets persisted when the return value is large (e.g. id lists).
 */
export async function runJob<T>(
  job: string,
  fn: (ctx: JobContext) => Promise<T>,
  opts: { now?: Date; stats?: (value: T) => JobStats } = {},
): Promise<T> {
  const db = getDb();
  const now = opts.now ?? new Date();
  const log = getLogger(`job.${job}`);
  const [row] = await db
    .insert(jobRuns)
    .values({ job, status: 'running', startedAt: now })
    .returning({ id: jobRuns.id });
  const runId = row!.id;
  const started = Date.now();
  try {
    const value = await fn({ job, runId, now, log });
    const stats: JobStats = {
      ...(opts.stats ? opts.stats(value) : asStats(value)),
      durationMs: Date.now() - started,
    };
    await db
      .update(jobRuns)
      .set({ status: 'ok', finishedAt: new Date(), stats })
      .where(eq(jobRuns.id, runId));
    log.info(stats, `${job} finished`);
    return value;
  } catch (err) {
    await db
      .update(jobRuns)
      .set({ status: 'error', finishedAt: new Date(), error: errorSummary(err, 2000) })
      .where(eq(jobRuns.id, runId))
      .catch(() => undefined);
    log.error({ err }, `${job} failed`);
    throw err;
  }
}

/** Marks a job as skipped (e.g. outside its active hours) without running it. */
export async function recordSkippedJob(job: string, reason: string): Promise<void> {
  await getDb()
    .insert(jobRuns)
    .values({ job, status: 'skipped', finishedAt: new Date(), stats: { reason } });
}
