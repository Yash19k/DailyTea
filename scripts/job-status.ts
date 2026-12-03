/**
 * `pnpm jobs:status [hours]` (local DB) or `pnpm prod status [hours]` (production): database
 * versions, row counts, and every job's runs in the last N hours (default 24) with failures.
 */
import './_env';
import { closeDb, getDb } from '@techpulse/core/db';
import { sql } from 'drizzle-orm';

const hours = Number(process.argv[2] ?? 24) || 24;
const db = getDb();

type Versions = { pg: string; vector: string | null };
type Counts = {
  sources: number;
  enabled: number;
  articles: number;
  unprocessed: number;
  clusters: number;
  classified: number;
};
type JobRow = {
  job: string;
  runs: number;
  ok: number;
  failed: number;
  running: number;
  skipped: number;
  last_start: string;
  last_status: string;
  last_error: string | null;
};

try {
  const [v] = (
    await db.execute<Versions>(sql`
      select current_setting('server_version') as pg,
             (select extversion from pg_extension where extname = 'vector') as vector`)
  ).rows;
  const [c] = (
    await db.execute<Counts>(sql`
      select (select count(*)::int from sources) as sources,
             (select count(*)::int from sources where enabled) as enabled,
             (select count(*)::int from articles) as articles,
             (select count(*)::int from articles where processed_at is null) as unprocessed,
             (select count(*)::int from clusters) as clusters,
             (select count(*)::int from clusters where classified_at is not null) as classified`)
  ).rows;
  console.log(`Postgres ${v?.pg}, pgvector ${v?.vector ?? 'not installed'}`);
  console.log(
    `sources ${c?.enabled}/${c?.sources} enabled · articles ${c?.articles} (${c?.unprocessed} unprocessed) · ` +
      `clusters ${c?.clusters} (${c?.classified} classified)`,
  );

  const jobs = (
    await db.execute<JobRow>(sql`
      select job,
             count(*)::int as runs,
             count(*) filter (where status = 'ok')::int as ok,
             count(*) filter (where status = 'error')::int as failed,
             count(*) filter (where status = 'running')::int as running,
             count(*) filter (where status = 'skipped')::int as skipped,
             max(started_at)::text as last_start,
             (array_agg(status order by started_at desc))[1] as last_status,
             (array_agg(error order by started_at desc) filter (where status = 'error'))[1] as last_error
      from job_runs
      where started_at > now() - make_interval(hours => ${hours})
      group by job
      order by job`)
  ).rows;
  console.log(`\nJob runs in the last ${hours} h:`);
  for (const j of jobs) {
    console.log(
      `  ${j.job.padEnd(16)} ${String(j.runs).padStart(4)} runs  ok ${String(j.ok).padStart(4)}  ` +
        `failed ${String(j.failed).padStart(3)}  running ${j.running}  last ${j.last_start.slice(0, 16)} (${j.last_status})`,
    );
    if (j.last_error)
      console.log(`      last error: ${j.last_error.slice(0, 160).replace(/\s+/g, ' ')}`);
  }
  const failed = jobs.reduce((n, j) => n + j.failed, 0);
  console.log(jobs.length ? `\n${failed === 0 ? '✔' : '✖'} ${failed} failed run(s)` : '  (none)');
} finally {
  await closeDb();
}
