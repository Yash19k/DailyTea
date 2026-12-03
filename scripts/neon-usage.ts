/**
 * `pnpm neon:usage` — how much of the Neon free plan the production database has used this
 * month: compute-hours (the free plan includes 100 per project), awake time and storage.
 * Reads NEON_API_KEY and NEON_PROJECT_ID from .env.local; changes nothing.
 */
import './_env';

const FREE_CU_HOURS = 100;
const apiKey = process.env.NEON_API_KEY || '';
const projectId = process.env.NEON_PROJECT_ID || '';

if (!apiKey || !projectId) {
  console.error('Set NEON_API_KEY and NEON_PROJECT_ID in .env.local (see .env.example).');
  process.exit(1);
}

interface NeonProject {
  name: string;
  region_id: string;
  pg_version: number;
  compute_time_seconds: number;
  active_time_seconds: number;
  synthetic_storage_size?: number;
  consumption_period_start: string;
  consumption_period_end: string;
  created_at: string;
}
interface NeonEndpoint {
  id: string;
  current_state: string;
  autoscaling_limit_min_cu: number;
  autoscaling_limit_max_cu: number;
  last_active?: string;
}

async function neon<T>(path: string): Promise<T> {
  const res = await fetch(`https://console.neon.tech/api/v2${path}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Neon API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const id = encodeURIComponent(projectId);
const [{ project }, { endpoints }] = await Promise.all([
  neon<{ project: NeonProject }>(`/projects/${id}`),
  neon<{ endpoints: NeonEndpoint[] }>(`/projects/${id}/endpoints`),
]);

const start = new Date(project.consumption_period_start);
const end = new Date(project.consumption_period_end);
const share = (from: Date) =>
  Math.max(0, Math.min(1, (Date.now() - from.getTime()) / (end.getTime() - from.getTime())));
const elapsed = share(start);
// A project created mid-month has only run since then: project from its creation.
const created = new Date(project.created_at);
const running = share(created > start ? created : start);
// Neon reports compute in CU-seconds and awake time in seconds.
const cuHours = project.compute_time_seconds / 3600;
const awakeHours = project.active_time_seconds / 3600;
const projected = running > 0.02 ? cuHours / running : undefined;
const fmt = (n: number) => n.toFixed(1);

console.log(`${project.name}: Postgres ${project.pg_version}, ${project.region_id}`);
console.log(
  `period ${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)} (${Math.round(elapsed * 100)} % elapsed)`,
);
console.log(
  `compute: ${fmt(cuHours)} of ${FREE_CU_HOURS} CU-hours (${Math.round((cuHours / FREE_CU_HOURS) * 100)} %)` +
    (projected === undefined ? '' : `, on course for ~${fmt(projected)} this month`),
);
console.log(`awake: ${fmt(awakeHours)} h`);
// Neon updates the storage figure some hours after writes.
if (project.synthetic_storage_size)
  console.log(`storage: ${(project.synthetic_storage_size / 1024 ** 2).toFixed(0)} MB`);
for (const e of endpoints)
  console.log(
    `endpoint ${e.id}: ${e.current_state}, ${e.autoscaling_limit_min_cu}–${e.autoscaling_limit_max_cu} CU` +
      (e.last_active ? `, last active ${e.last_active}` : ''),
  );
if (projected !== undefined && projected > FREE_CU_HOURS * 0.9)
  console.log('\nWarning: on course to use up the free compute-hours; widen the job bursts.');
