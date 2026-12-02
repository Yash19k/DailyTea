import type { EngagementRefreshResult, RankJobResult } from '@techpulse/core/jobs';
import { CATEGORY_SHORT } from '@techpulse/core/shared';
import { printTable } from './_table';

/** One line per engagement refresh: what changed, what was skipped. */
export function printEngagement(e: EngagementRefreshResult): void {
  const part = (
    name: string,
    r: { changed: number; skipped?: string; error?: string },
    of: number,
  ) =>
    `${name} ${r.skipped ? `skipped (${r.skipped})` : r.error ? `failed (${r.error})` : `${r.changed}/${of} changed`}`;
  console.log(
    `engagement: ${e.updated} articles updated · ${part('HN', e.hn, e.hn.stories)} · ${part('HF', e.hf, e.hf.papers)} · ${part('Bluesky', e.bsky, e.bsky.posts)} · history points ${e.history}`,
  );
  for (const w of e.warnings) console.log(`  ! ${w}`);
}

/** The hottest visible stories with their chips, plus what the merge pass did. */
export function printHotReport(r: RankJobResult): void {
  if (r.mergedPairs.length) {
    console.log(`\n── Duplicate clusters merged (${r.merged} of ${r.mergeChecked} checked) ──`);
    for (const p of r.mergedPairs.slice(0, 15)) {
      console.log(`  "${p.dropTitle}"\n    → "${p.keepTitle}" (${p.rule})`);
    }
  }
  console.log('\n── Top 10 hot ─────────────────────────────────────────────────');
  printTable(
    ['HOT', 'SCORE', 'SRC', 'AGE', 'CAT', 'TITLE', 'WHY HOT'],
    r.top.map((c) => [
      c.hotDisplay,
      c.hotScore.toFixed(3),
      c.sourceCount,
      `${(c.components.ageH ?? 0).toFixed(1)}h`,
      CATEGORY_SHORT[c.category],
      c.title,
      c.whyHot.join(' · '),
    ]),
    58,
  );
  console.log(
    `\nranked ${r.ranked} clusters · ${r.displayed} in the 48 h window · merged ${r.merged} duplicates (${r.mergeChecked} checked)${r.breaking ? ` · breaking: ${r.breaking.title}` : ''}`,
  );
}
