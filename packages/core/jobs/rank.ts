import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { mergeDuplicateClusters, type MergedPair } from '../pipeline/merge';
import { claimBreaking, rankClusters, type BreakingAlert, type RankedCluster } from '../ranking';
import { errorSummary } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * The `rank` job (6 min into every 30-minute burst; SPEC §13.1 asks for 15): merge duplicate clusters touched since the
 * last successful run, re-score the 72 h window, then claim at most one breaking alert
 * and hand it to the notifier hook.
 */

/** Overlap with the previous run: process jobs stamp clusters with their own start time. */
const MERGE_LOOKBACK_MS = 30 * 60_000;

export type BreakingNotifier = (alert: BreakingAlert) => Promise<void>;

export interface RankJobResult {
  mergeChecked: number;
  merged: number;
  mergedPairs: Array<Pick<MergedPair, 'keepTitle' | 'dropTitle' | 'rule'>>;
  ranked: number;
  displayed: number;
  breaking: BreakingAlert | null;
  notifyError?: string;
  /** Hottest visible clusters (not persisted in job_runs beyond the top 5). */
  top: RankedCluster[];
}

async function lastSuccessfulRun(job: string): Promise<Date | null> {
  const { rows } = await getDb().execute<{ at: Date | string | null }>(sql`
    select max(started_at) as at from job_runs where job = ${job} and status = 'ok'`);
  const at = rows[0]?.at;
  return at ? new Date(at) : null;
}

export async function runRank(
  opts: {
    now?: Date;
    /** 'window' re-checks every cluster in the 72 h window for duplicates. */
    mergeSince?: Date | 'window';
    onBreaking?: BreakingNotifier;
  } = {},
): Promise<RankJobResult> {
  const now = opts.now ?? new Date();
  const log = getLogger('rank');

  let since: Date | undefined;
  if (opts.mergeSince instanceof Date) since = opts.mergeSince;
  else if (opts.mergeSince !== 'window') {
    const last = await lastSuccessfulRun('rank');
    if (last) since = new Date(last.getTime() - MERGE_LOOKBACK_MS);
  }
  const merge = await mergeDuplicateClusters({ now, since });
  const rank = await rankClusters({ now });

  const breaking = await claimBreaking(rank.clusters, now);
  let notifyError: string | undefined;
  if (breaking) {
    log.info(
      { cluster: breaking.clusterId, sources: breaking.sourceCount },
      `breaking: ${breaking.title}`,
    );
    if (opts.onBreaking) {
      // The claim stands even if delivery fails: at most once beats a double push.
      await opts.onBreaking(breaking).catch((err: unknown) => {
        notifyError = errorSummary(err, 300);
        log.error({ err, cluster: breaking.clusterId }, 'breaking notifier failed');
      });
    }
  }

  return {
    mergeChecked: merge.checked,
    merged: merge.merged,
    mergedPairs: merge.pairs.map(({ keepTitle, dropTitle, rule }) => ({
      keepTitle,
      dropTitle,
      rule,
    })),
    ranked: rank.ranked,
    displayed: rank.displayed,
    breaking,
    ...(notifyError ? { notifyError } : {}),
    top: rank.clusters.filter((c) => c.displayed).slice(0, 10),
  };
}

/** What `job_runs.stats` keeps of a rank run. */
export function summarizeRank(r: RankJobResult): Record<string, unknown> {
  return {
    mergeChecked: r.mergeChecked,
    merged: r.merged,
    ranked: r.ranked,
    displayed: r.displayed,
    breaking: r.breaking ? { id: r.breaking.clusterId, title: r.breaking.title } : null,
    ...(r.notifyError ? { notifyError: r.notifyError } : {}),
    top: r.top.slice(0, 5).map((c) => ({ title: c.title, hot: c.hotDisplay })),
  };
}
