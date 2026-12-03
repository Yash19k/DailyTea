import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import type { FeedMeta, SourceHealth, SourceHealthStatus, SourceRunStatus } from '../shared';
import type { SourceConfigJson } from '../db/schema';

/** Jobs whose success means the feed changed ("Updated 3 min ago"). */
const FEED_JOBS = ['ingest', 'ingest-all', 'rank'];

export async function getFeedMeta(): Promise<FeedMeta> {
  const { rows } = await getDb().execute<{ at: Date | string | null }>(sql`
    select coalesce(
      (select max(finished_at) from job_runs
       where status = 'ok' and job in (select jsonb_array_elements_text(${JSON.stringify(FEED_JOBS)}::jsonb))),
      (select max(fetched_at) from articles)
    ) as at`);
  const at = rows[0]?.at;
  return { updatedAt: at ? new Date(at).toISOString() : null };
}

type SourceRow = {
  slug: string;
  name: string;
  type: string;
  homepage: string | null;
  url: string;
  weight: number;
  enabled: boolean;
  disabled_reason: string | null;
  last_status: SourceRunStatus | null;
  last_fetched_at: Date | string | null;
  last_item_count: number | null;
  last_error: string | null;
  config: SourceConfigJson | null;
  articles_24h: number;
};

function healthOf(r: SourceRow): { status: SourceHealthStatus; note: string | null } {
  if (!r.enabled) return { status: 'disabled', note: r.disabled_reason ?? 'Turned off' };
  switch (r.last_status) {
    case 'ok':
      return { status: 'ok', note: null };
    case 'not_modified':
      return { status: 'quiet', note: 'Nothing new since the last check' };
    case 'empty':
      return { status: 'empty', note: 'No recent items' };
    case 'skipped':
      return { status: 'skipped', note: 'Not configured' };
    case 'error':
      return { status: 'failing', note: r.last_error ? r.last_error.slice(0, 120) : 'Failing' };
    default:
      return { status: 'quiet', note: 'Not fetched yet' };
  }
}

/** Every source with its live status (the /about page). */
export async function getSourcesHealth(now: Date = new Date()): Promise<SourceHealth[]> {
  const since = new Date(now.getTime() - 86_400_000);
  const { rows } = await getDb().execute<SourceRow>(sql`
    select s.slug, s.name, s.type, s.homepage, s.url, s.weight, s.enabled, s.disabled_reason,
           s.last_status, s.last_fetched_at, s.last_item_count, s.last_error, s.config,
           (select count(*)::int from articles a
            where a.source_id = s.id and a.fetched_at >= ${since}) as articles_24h
    from sources s
    order by lower(s.name)`);
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    type: r.type,
    homepage: r.homepage,
    weight: r.weight,
    official: r.config?.official === true,
    ...healthOf(r),
    lastFetchedAt: r.last_fetched_at ? new Date(r.last_fetched_at).toISOString() : null,
    lastItemCount: r.last_item_count,
    articles24h: r.articles_24h,
  }));
}
