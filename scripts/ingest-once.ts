/**
 * `pnpm ingest:once [--only slug,slug] [--no-process]` — integration run against the
 * local DB (SPEC §14): seeds missing sources, fetches every enabled source once, then
 * extracts/embeds/clusters the new articles, classifies clusters (when an LLM is
 * configured), refreshes engagement, merges duplicate clusters and ranks, then prints a
 * report: items per source, failures, the biggest clusters with their outlets and the
 * top 10 hot stories with their why-hot chips.
 */
import './_env';
import { articles, closeDb, getDb } from '@techpulse/core/db';
import {
  processAll,
  refreshEngagement,
  runIngestAll,
  runJob,
  runRank,
  summarizeIngest,
  summarizeRank,
} from '@techpulse/core/jobs';
import { llmStatus } from '@techpulse/core/llm';
import { classifyPending } from '@techpulse/core/pipeline';
import { seedSources } from '@techpulse/core/sources';
import { sql } from 'drizzle-orm';
import { printEngagement, printHotReport } from './_hot';
import { argValue, hasFlag, printTable } from './_table';

const only = argValue('only')
  ?.split(',')
  .map((s) => s.trim());

try {
  const seeded = await seedSources();
  if (seeded.inserted) console.log(`seeded ${seeded.inserted} new sources`);

  const ingest = await runJob(
    'ingest-once',
    () => runIngestAll({ slugs: only, force: !only, concurrency: 5 }),
    { stats: (res) => summarizeIngest(res.results) },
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
  const db = getDb();
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(articles);
  console.log(
    `\n${withItems}/${considered} sources returned items · ${ingest.newArticleIds.length} new articles this run · ${total} articles in DB · ${failed.length} failures`,
  );
  for (const f of failed) console.log(`  ✖ ${f.slug}: ${f.error}`);

  if (!hasFlag('no-process')) {
    const status = llmStatus();
    console.log(
      `\nLLM: ${status.provider ?? 'none'} · embeddings: ${status.embeddingProvider ?? 'none (lexical clustering)'}`,
    );
    const processed = await runJob('process', ({ now }) => processAll({ now }));
    console.log('── Pipeline ───────────────────────────────────────────────────');
    console.log(
      `processed ${processed.articles} · extracted ${JSON.stringify(processed.extracted)} · embedded ${processed.embedded}${processed.embedSkipped ? ` (skipped: ${processed.embedSkipped})` : ''} · clusters created ${processed.created} · joined ${processed.joined} · failed ${processed.failed}`,
    );
    const classified = await runJob('classify', ({ now }) =>
      classifyPending({ now, maxBatches: 20 }),
    );
    console.log(
      classified.skipped
        ? `classification skipped: ${classified.skipped}`
        : `classified ${classified.classified} clusters in ${classified.batches} batches (${classified.deferred} deferred, ${classified.hidden} hidden as not tech)${classified.stoppedReason ? ` · stopped: ${classified.stoppedReason}` : ''}`,
    );

    // Explicit aliases: inside a drizzle subquery `${clusters.id}` renders as a bare "id",
    // which would bind to articles.id.
    const { rows: biggest } = await db.execute<{
      title: string;
      category: string;
      source_count: number;
      article_count: number;
      outlets: string | null;
    }>(sql`
      select c.title, c.category, c.source_count, c.article_count,
        (select string_agg(distinct coalesce(a.outlet, a.outlet_domain), ', ')
           from articles a where a.cluster_id = c.id) as outlets
      from clusters c
      order by c.source_count desc, c.article_count desc, c.last_updated_at desc
      limit 10`);
    console.log('\n── 10 biggest clusters ────────────────────────────────────────');
    printTable(
      ['SRC', 'ART', 'CATEGORY', 'TITLE', 'OUTLETS'],
      biggest.map((c) => [c.source_count, c.article_count, c.category, c.title, c.outlets ?? '']),
      64,
    );
    const [counts] = (
      await db.execute<{ clusters: number; multi: number }>(sql`
        select count(*)::int as clusters,
               count(*) filter (where source_count > 1)::int as multi
        from clusters`)
    ).rows;
    console.log(`\n${counts?.clusters ?? 0} clusters · ${counts?.multi ?? 0} with 2+ outlets`);

    console.log('');
    printEngagement(await runJob('engagement', ({ now }) => refreshEngagement({ now })));
    const ranked = await runJob('rank', ({ now }) => runRank({ now, mergeSince: 'window' }), {
      stats: summarizeRank,
    });
    printHotReport(ranked);
  }
} finally {
  await closeDb();
}
