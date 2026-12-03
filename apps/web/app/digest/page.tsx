import { listDigests } from '@techpulse/core/digest';
import { formatDigestDate, isDateString } from '@techpulse/core/shared';
import { Check } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Daily digests',
  description: 'Every daily Top 5 TechPulse has built, newest first.',
};

const PAGE = 30;

/** The digest archive (SPEC §11.1), 30 days per page. */
export default async function DigestArchivePage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const raw = (await searchParams).before;
  const before = typeof raw === 'string' && isDateString(raw) ? raw : undefined;
  const digests = await listDigests({ limit: PAGE, ...(before ? { before } : {}) });
  const last = digests.at(-1);

  return (
    <div className="mx-auto mt-6 max-w-2xl">
      <h1 className="text-2xl font-semibold">Daily digests</h1>
      <p className="mt-1 text-sm text-muted">
        The day’s Top 5 as it went to the group.{' '}
        <Link href="/digest/today" className="text-accent-text underline underline-offset-2">
          Today’s digest
        </Link>
      </p>

      {digests.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted">
          No digests yet. The first one is built at the next digest time.
        </p>
      ) : (
        <ol className="mt-6 space-y-3">
          {digests.map((d) => (
            <li key={d.date}>
              <Link
                href={`/digest/${d.date}`}
                className="block rounded-lg border border-border bg-surface p-3 hover:border-border-strong"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{formatDigestDate(d.date)}</span>
                  {d.postedAt && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-ok">
                      <Check aria-hidden className="size-3" />
                      Posted{d.postedVia === 'bot' ? ' by the bot' : ''}
                    </span>
                  )}
                </span>
                <span className="mt-1 line-clamp-2 block text-xs text-muted">
                  {d.titles.join(' · ')}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}

      {last && digests.length === PAGE && (
        <Link
          href={`/digest?before=${last.date}`}
          className="mt-5 inline-flex min-h-9 items-center rounded-md border border-border px-4 text-sm hover:bg-surface-2"
        >
          Older digests
        </Link>
      )}
    </div>
  );
}
