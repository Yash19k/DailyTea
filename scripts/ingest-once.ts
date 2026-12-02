/**
 * `pnpm ingest:once [--only slug,slug]` — integration run against the local DB:
 * seeds missing sources, fetches every enabled source once, then prints a report.
 * (Later phases append processing, clustering and ranking to the same run.)
 */
import './_env';
import { closeDb, getDb, articles } from '@techpulse/core/db';
import { runIngestAll, runJob, summarizeIngest } from '@techpulse/core/jobs';
import { seedSources } from '@techpulse/core/sources';
import { sql } from 'drizzle-orm';
import { argValue, printTable } from './_table';

const only = argValue('only')
  ?.split(',')
  .map((s) => s.trim());

try {
  const seeded = await seedSources();
  if (seeded.inserted) console.log(`seeded ${seeded.inserted} new sources`);

  const ingest = await runJob(
    'ingest-once',
    () => runIngestAll({ slugs: only, force: !only, concurrency: 5 }),
    {
      stats: (res) => summarizeIngest(res.results),
    },
  );

  console.log('\n── Ingest report ──────────────────────────────────────────────');
  printTable(
    ['STATUS', 'SOURCE', 'FOUND', 'NEW', 'UPD', 'MS', 'NOTE'],
    ingest.results
      .sort((a, b) => b.itemsNew - a.itemsNew)
      .map((r) => [
        r.status.toUpperCase(),
        r.slug,
        r.itemsFound,
        r.itemsNew,
        r.itemsUpdated,
        r.durationMs,
        r.error ?? r.warnings?.join('; ') ?? '',
      ]),
    60,
  );
  const failed = ingest.results.filter((r) => r.status === 'error');
  const withItems = ingest.results.filter((r) => r.itemsFound > 0).length;
  const considered = ingest.results.filter((r) => r.status !== 'skipped').length;

  const [{ total } = { total: 0 }] = await getDb()
    .select({ total: sql<number>`count(*)::int` })
    .from(articles);
  console.log(
    `\n${withItems}/${considered} sources returned items · ${ingest.newArticleIds.length} new articles this run · ${total} articles in DB · ${failed.length} failures`,
  );
  for (const f of failed) console.log(`  ✖ ${f.slug}: ${f.error}`);
} finally {
  await closeDb();
}
