import { getTrends, type Trend } from '@techpulse/core/trends';
import { TrendingUp } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { TimeAgo } from '@/components/time-ago';
import { entityHref } from '@/lib/links';

export const metadata: Metadata = {
  title: 'Trend radar',
  description: 'Companies, models and topics showing up more than usual in the last 24 hours.',
};

/** The trend radar (SPEC §11.3): top 10 rising entities with a 7-day sparkline. */
export default async function TrendsPage() {
  const trends = await getTrends(10);
  const computedAt = trends[0]?.computedAt;

  return (
    <div className="mx-auto mt-6 max-w-2xl">
      <h1 className="flex items-center gap-2 text-2xl font-semibold">
        <TrendingUp aria-hidden className="size-6 text-accent-text" />
        Trend radar
      </h1>
      <p className="mt-1 text-sm text-muted">
        Who and what is in more stories today than on a usual day this week.
        {computedAt && (
          <>
            {' '}
            Updated <TimeAgo iso={computedAt} />.
          </>
        )}
      </p>

      {trends.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted">
          No trends yet. The radar needs a few hours of classified stories; it updates every hour.
        </p>
      ) : (
        <ol className="mt-6 divide-y divide-border rounded-lg border border-border bg-surface">
          {trends.map((t, i) => (
            <TrendRow key={t.entity} trend={t} rank={i + 1} />
          ))}
        </ol>
      )}

      <p className="mt-4 text-xs text-muted">
        Rising score = (stories in the last 24 h − the daily average of the 7 days before) ÷ √(that
        average + 1). Tap an entry to see its stories.
      </p>
    </div>
  );
}

function TrendRow({ trend, rank }: { trend: Trend; rank: number }) {
  return (
    <li data-trend>
      <Link
        href={entityHref(trend.entity)}
        className="flex items-center gap-3 p-3 hover:bg-surface-2 focus-visible:bg-surface-2"
      >
        <span className="w-5 text-right font-mono text-sm text-muted">{rank}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{trend.entity}</span>
            {trend.isNew && (
              <span className="rounded bg-accent-soft px-1.5 font-mono text-[10px] text-accent-text uppercase">
                new
              </span>
            )}
          </span>
          <span className="mt-0.5 block font-mono text-[11px] text-muted">
            {trend.count24h} {trend.count24h === 1 ? 'story' : 'stories'} today · usual{' '}
            {trend.baselineDaily}/day
          </span>
        </span>
        <Sparkline values={trend.sparkline} />
        <span
          className={`w-12 text-right font-mono text-sm ${trend.risingScore > 0 ? 'text-accent-text' : 'text-muted'}`}
          title="Rising score"
        >
          {trend.risingScore > 0 ? '+' : ''}
          {trend.risingScore.toFixed(1)}
        </span>
      </Link>
    </li>
  );
}

/** Seven days of story counts, oldest first, as a small line. */
function Sparkline({ values }: { values: number[] }) {
  const w = 84;
  const h = 24;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`)
    .join(' ');
  return (
    <svg
      role="img"
      aria-label={`Stories per day, last 7 days: ${values.join(', ')}`}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 text-accent"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}
