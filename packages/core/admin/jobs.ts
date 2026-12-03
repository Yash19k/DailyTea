import { desc } from 'drizzle-orm';
import { getDb } from '../db/client';
import { jobRuns } from '../db/schema';
import type { JobName } from '../jobs/registry';
import {
  ADMIN_ACTION_INFO,
  type AdminAction,
  type JobRunView,
  type TriggerResult,
} from '../shared/admin';
import { AppError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * The admin job log and "run now" buttons (SPEC §11.7). On AWS the web function invokes
 * the jobs stack's admin-run function asynchronously (a request can't outlive its
 * response there); locally the jobs run inside the web server, after the response.
 */

export async function recentJobRuns(limit = 50): Promise<JobRunView[]> {
  const rows = await getDb().select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(limit);
  return rows.map((r) => ({
    id: Number(r.id),
    job: r.job,
    status: r.status,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    durationMs: r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
    stats: r.stats ?? null,
    error: r.error,
  }));
}

/** What each admin action runs: `remote` on AWS (admin-run), `local` in this process. */
export const ADMIN_ACTIONS: Record<
  AdminAction,
  { label: string; remote: string; local: readonly JobName[] }
> = {
  // 'ingest-dispatch' fans the sources out over the queues, like the schedule does.
  ingest: {
    label: ADMIN_ACTION_INFO.ingest.label,
    remote: 'ingest-dispatch',
    local: ['ingest-all', 'process', 'rank'],
  },
  top5: { label: ADMIN_ACTION_INFO.top5.label, remote: 'share-picker', local: ['share-picker'] },
  digest: {
    label: ADMIN_ACTION_INFO.digest.label,
    remote: 'digest-rebuild',
    local: ['digest-rebuild'],
  },
  quiz: {
    label: ADMIN_ACTION_INFO.quiz.label,
    remote: 'quiz-regenerate',
    local: ['quiz-regenerate'],
  },
  rank: { label: ADMIN_ACTION_INFO.rank.label, remote: 'rank', local: ['rank'] },
};

export const isAdminAction = (v: unknown): v is AdminAction =>
  typeof v === 'string' && Object.hasOwn(ADMIN_ACTIONS, v);

/** Jobs the admin-run function accepts by name (a registered job, or the dispatcher). */
export const REMOTE_JOBS: ReadonlySet<string> = new Set(
  Object.values(ADMIN_ACTIONS).map((a) => a.remote),
);

/** Jobs started in this process, so a double tap doesn't run them twice at once. */
const runningLocally = new Set<AdminAction>();

/**
 * Starts an admin action. `invoke` (AWS) hands the job to the admin-run function; otherwise
 * `runLocal` runs the jobs here in the background (`runJobsInProcess` from core/jobs).
 *
 * The runner is passed in rather than imported: a dynamic import() of the registry here made
 * esbuild wrap it in a lazy initializer that the jobs bundle never called (every scheduled
 * function failed with JOBS undefined), and a static one would load the whole pipeline
 * into every web route that imports core/admin.
 */
export async function triggerAdminAction(
  action: AdminAction,
  opts: {
    invoke?: (job: string) => Promise<void>;
    runLocal?: (jobs: readonly JobName[]) => Promise<void>;
  } = {},
): Promise<TriggerResult> {
  const def = ADMIN_ACTIONS[action];
  if (opts.invoke) {
    await opts.invoke(def.remote);
    return { action, mode: 'remote', jobs: [def.remote] };
  }
  if (process.env.AWS_LAMBDA_FUNCTION_NAME || !opts.runLocal) {
    // Background work in a Lambda freezes with the response: refuse instead of losing it.
    throw new AppError('jobs_unavailable', 'ADMIN_RUN_FUNCTION is not configured.', 503);
  }
  if (runningLocally.has(action)) {
    throw new AppError('already_running', `${def.label} is already running.`, 409);
  }
  runningLocally.add(action);
  const log = getLogger('admin.jobs');
  void opts
    .runLocal(def.local)
    .catch((err: unknown) => log.warn({ err, action }, 'admin action stopped')) // runJob recorded it
    .finally(() => runningLocally.delete(action));
  return { action, mode: 'local', jobs: [...def.local] };
}
