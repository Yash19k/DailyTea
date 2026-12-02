import { classifyPending } from '../pipeline/classify';
import { runIngestAll, summarizeIngest } from './ingest';
import { processAll } from './process';
import type { JobStats } from './runner';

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
} satisfies Record<string, JobDefinition>;

export type JobName = keyof typeof JOBS;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}
