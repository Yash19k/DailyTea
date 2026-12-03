/**
 * `pnpm prod <command>` — runs a maintenance command against PRODUCTION, with the
 * configuration from SSM (/dailytea/prod/*) instead of .env.local:
 *
 *   pnpm prod migrate          apply database migrations (direct URL)
 *   pnpm prod seed [--sync]    seed / sync the sources table
 *   pnpm prod job <name>       run one job (recorded in job_runs like the Lambda)
 *   pnpm prod hot [flags]      ranking report (pnpm report:hot)
 *   pnpm prod status [hours]   versions, counts and job runs (default: last 24 h)
 */
import { loadSsmEnv } from '@dailytea/core/aws';
import { REGION, SSM_PREFIX } from './_aws';

const [command, ...rest] = process.argv.slice(2);
const scripts: Record<string, string> = {
  seed: './seed.ts',
  job: './run-job.ts',
  hot: './hot-report.ts',
  status: './job-status.ts',
};

if (!command || (command !== 'migrate' && !scripts[command])) {
  console.error('Usage: pnpm prod <migrate | seed | job <name> | hot | status [hours]>');
  process.exit(1);
}

// _env.ts skips .env.local when this is set, so local settings never leak into a prod run.
process.env.DAILYTEA_PROD = '1';
const names = await loadSsmEnv(SSM_PREFIX, REGION);
if (!names.includes('DATABASE_URL')) {
  console.error(
    `No DATABASE_URL under ${SSM_PREFIX}: run pnpm aws:secrets after pnpm deploy:base.`,
  );
  process.exit(1);
}
console.log(`Production config: ${names.length} parameters from ${SSM_PREFIX}`);

if (command === 'migrate') {
  const { runMigrations } = await import('@dailytea/core/db');
  await runMigrations();
  console.log('✔ migrations applied');
} else {
  // The target script reads its own arguments from process.argv[2…].
  process.argv = [process.argv[0]!, scripts[command]!, ...rest];
  await import(scripts[command]!);
}
