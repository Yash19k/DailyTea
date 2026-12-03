import { runDigest } from '../digest/service';
import { classifyPending } from '../pipeline/classify';
import { mergeDuplicateClusters } from '../pipeline/merge';
import { pushBreaking } from '../push/breaking';
import { runQuiz } from '../quiz/generate';
import { runTrends } from '../trends';
import { runCleanup } from './cleanup';
import { refreshEngagement } from './engagement';
import { runIngestAll, summarizeIngest } from './ingest';
import { processAll } from './process';
import { runRank, summarizeRank } from './rank';
import { runJob, type JobStats } from './runner';
import { runSharePicker, summarizeSharePicker } from './share-picker';

/**
 * Named jobs for `pnpm job <name>`, admin "run now" buttons and Lambda handlers.
 * `stats` picks what goes into job_runs when the return value is large.
 */
export interface JobDefinition<T = unknown> {
  description: string;
  run: (now: Date) => Promise<T>;
  stats?: (value: T) => JobStats;
}

const job = <T>(def: JobDefinition<T>) => def as JobDefinition;

export const JOBS = {
  ingest: job({
    description: 'Fetch every source that is due (SPEC §3.3 cadence)',
    run: (now) => runIngestAll({ now }),
    stats: (r) => summarizeIngest(r.results),
  }),
  'ingest-all': job({
    description: 'Fetch every enabled source now, ignoring cadence',
    run: (now) => runIngestAll({ now, force: true }),
    stats: (r) => summarizeIngest(r.results),
  }),
  process: job({
    description: 'Extract → embed → cluster all unprocessed articles',
    run: (now) => processAll({ now }),
  }),
  classify: job({
    description: 'Batch-classify unclassified clusters (needs an LLM)',
    run: (now) => classifyPending({ now }),
  }),
  engagement: job({
    description: 'Refresh HN / Bluesky / HF counts for clusters < 48 h old',
    run: (now) => refreshEngagement({ now }),
  }),
  rank: job({
    description: 'Merge duplicate clusters, then hot scores, why-hot chips, breaking alert',
    run: (now) =>
      runRank({
        now,
        onBreaking: async (alert) => {
          await pushBreaking(alert);
        },
      }),
    stats: summarizeRank,
  }),
  'share-picker': job({
    description: 'Pick the Top 5 to share (LLM rubric) and pre-generate their summaries',
    run: (now) => runSharePicker({ now }),
    stats: summarizeSharePicker,
  }),
  digest: job({
    description: "Build today's digest (Top 5 + trending terms) and push the reminder",
    run: (now) => runDigest({ now }),
  }),
  'digest-rebuild': job({
    description: "Rebuild today's digest without pushing (a posted digest stays as it is)",
    run: (now) => runDigest({ now, push: false }),
  }),
  trends: job({
    description: 'Recount entities per hour and store the rising-trends snapshot',
    run: (now) => runTrends({ now }),
  }),
  quiz: job({
    description: "Generate this week's quiz (10 questions from the top 20 stories)",
    run: (now) => runQuiz({ now }),
  }),
  'quiz-regenerate': job({
    description: "Regenerate this week's quiz (its leaderboard starts over)",
    run: (now) => runQuiz({ now, force: true }),
  }),
  cleanup: job({
    description:
      'Prune old data: article text after 14 days, untouched stories after 60 (SPEC §12)',
    run: (now) => runCleanup({ now }),
  }),
  merge: job({
    description: 'Check every cluster in the 72 h window for duplicates and merge them',
    run: (now) => mergeDuplicateClusters({ now }),
    stats: (r) => ({ checked: r.checked, merged: r.merged }),
  }),
} satisfies Record<string, JobDefinition>;

export type JobName = keyof typeof JOBS;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}

/** Runs registered jobs one after another in this process, each recorded in job_runs. */
export async function runJobsInProcess(names: readonly JobName[]): Promise<void> {
  for (const name of names) {
    const def = JOBS[name];
    await runJob(name, ({ now }) => def.run(now), { stats: def.stats });
  }
}
