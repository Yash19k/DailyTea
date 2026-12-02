/**
 * `pnpm job <name>` — runs one job locally against the configured DB, recorded in
 * job_runs exactly like the Lambda would. `pnpm job` alone lists the jobs.
 */
import './_env';
import { closeDb } from '@techpulse/core/db';
import { isJobName, JOBS, runJob } from '@techpulse/core/jobs';

const name = process.argv[2];
if (!name || !isJobName(name)) {
  if (name) console.error(`Unknown job "${name}".`);
  console.log('Jobs:');
  for (const [n, def] of Object.entries(JOBS)) console.log(`  ${n.padEnd(12)} ${def.description}`);
  process.exit(name ? 1 : 0);
}

try {
  const def = JOBS[name];
  const value = await runJob(name, ({ now }) => def.run(now), { stats: def.stats });
  console.log(JSON.stringify(def.stats ? def.stats(value) : value, null, 2));
} finally {
  await closeDb();
}
