/**
 * `pnpm report:hot [--engagement] [--merge-all]` — re-rank the configured DB without
 * fetching sources: optionally refresh engagement counts first, merge duplicate clusters
 * (only those touched since the last rank run, or the whole 72 h window with
 * --merge-all), score everything and print the top 10 with their why-hot chips.
 */
import './_env';
import { closeDb } from '@techpulse/core/db';
import { refreshEngagement, runJob, runRank, summarizeRank } from '@techpulse/core/jobs';
import { printEngagement, printHotReport } from './_hot';
import { hasFlag } from './_table';

try {
  if (hasFlag('engagement')) {
    printEngagement(await runJob('engagement', ({ now }) => refreshEngagement({ now })));
  }
  const ranked = await runJob(
    'rank',
    ({ now }) => runRank({ now, mergeSince: hasFlag('merge-all') ? 'window' : undefined }),
    { stats: summarizeRank },
  );
  printHotReport(ranked);
} finally {
  await closeDb();
}
