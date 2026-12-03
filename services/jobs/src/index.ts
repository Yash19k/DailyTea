/**
 * Lambda handlers (SPEC §13.1). Thin on purpose: each one loads the SSM parameters once
 * per cold start, then calls a job in @techpulse/core. Every run is recorded in job_runs
 * by runJob, and errors are re-thrown so Lambda counts them for the CloudWatch alarm.
 */
import type { SQSEvent } from 'aws-lambda';
import { loadSsmEnv } from '@techpulse/core/aws';
import { REMOTE_JOBS } from '@techpulse/core/admin';
import { requireEnv } from '@techpulse/core/env';
import {
  isJobName,
  JOBS,
  processArticles,
  runIngestSource,
  runJob,
  selectDueSources,
  selectStaleUnprocessed,
} from '@techpulse/core/jobs';
import { getLogger } from '@techpulse/core/util';
import { ingestMessage, parseMessage, processMessage, sendJson } from './queue';

/**
 * A ProcessQueue message is retried for up to 3 × 30 min (visibility timeout) before it
 * reaches the DLQ; articles still unprocessed after that are queued again.
 */
const STALE_ARTICLE_MINUTES = 120;

let ready: Promise<unknown> | undefined;

/** Loads /techpulse/prod/* into process.env once per container. */
export function bootstrap(): Promise<unknown> {
  ready ??= loadSsmEnv().catch((err: unknown) => {
    ready = undefined;
    throw err;
  });
  return ready;
}

/**
 * Every 20 min (60 at night): queue the sources that are due, plus stuck articles.
 * `force` (admin "Run ingest now") queues every enabled source.
 */
export async function ingestDispatch(
  event: { force?: unknown } | null = null,
): Promise<Record<string, number>> {
  await bootstrap();
  const force = event?.force === true;
  return runJob('ingest-dispatch', async ({ now }) => {
    const due = await selectDueSources(now, { force });
    const enqueued = await sendJson(
      requireEnv('INGEST_QUEUE_URL'),
      due.map((s) => ({ sourceId: s.id })),
    );
    const stale = await selectStaleUnprocessed({ now, minAgeMinutes: STALE_ARTICLE_MINUTES });
    const requeued = await sendJson(
      requireEnv('PROCESS_QUEUE_URL'),
      stale.map((articleId) => ({ articleId })),
    );
    return { due: due.length, enqueued, requeued };
  });
}

/** IngestQueue: fetch one source, then queue its new articles for processing. */
export async function ingestWorker(event: SQSEvent): Promise<void> {
  await bootstrap();
  const log = getLogger('lambda.ingest');
  for (const record of event.Records) {
    const { sourceId } = parseMessage(ingestMessage, record.body);
    const result = await runIngestSource(sourceId);
    const queued = await sendJson(
      requireEnv('PROCESS_QUEUE_URL'),
      result.newArticleIds.map((articleId) => ({ articleId })),
    );
    log.info(
      { source: result.slug, status: result.status, found: result.itemsFound, queued },
      'source ingested',
    );
  }
}

/** ProcessQueue (batches of 10): extract → embed → cluster those articles. */
export async function processWorker(event: SQSEvent): Promise<Record<string, unknown>> {
  await bootstrap();
  const ids = [
    ...new Set(event.Records.map((r) => parseMessage(processMessage, r.body).articleId)),
  ];
  const stats = await runJob('process', ({ now }) =>
    processArticles({ ids, now, limit: ids.length }),
  );
  return { ...stats };
}

async function runRegistered(name: string): Promise<Record<string, unknown>> {
  if (!isJobName(name)) throw new Error(`"${name}" is not a registered job`);
  const def = JOBS[name];
  const value = await runJob(name, ({ now }) => def.run(now), { stats: def.stats });
  return { job: name, ...(def.stats ? def.stats(value) : {}) };
}

/** Scheduled jobs: the function's JOB_NAME picks the job from the registry. */
export async function scheduled(): Promise<Record<string, unknown>> {
  await bootstrap();
  return runRegistered(process.env.JOB_NAME ?? '');
}

/**
 * /admin's run-now buttons (invoked asynchronously by the web function): `{ job }` names
 * one of the admin actions' jobs; anything else is refused.
 */
export async function adminRun(event: { job?: unknown } | null): Promise<Record<string, unknown>> {
  await bootstrap();
  const job = typeof event?.job === 'string' ? event.job : '';
  if (!REMOTE_JOBS.has(job)) throw new Error(`admin-run: "${job}" is not an admin job`);
  if (job === 'ingest-dispatch') return ingestDispatch({ force: true });
  return runRegistered(job);
}
