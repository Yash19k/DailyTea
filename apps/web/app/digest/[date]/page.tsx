import { getDigest } from '@techpulse/core/digest';
import { getEnv } from '@techpulse/core/env';
import {
  CATEGORY_SHORT,
  formatDigestDate,
  istDateString,
  type DigestView,
} from '@techpulse/core/shared';
import { NotFoundError, ValidationError } from '@techpulse/core/util';
import { Archive, TrendingUp } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { DigestShare } from '@/components/digest-share';
import { ExternalLink } from '@/components/external-link';
import { entityHref, storyPath } from '@/lib/links';

type Params = { params: Promise<{ date: string }> };
type Loaded = { kind: 'digest'; digest: DigestView } | { kind: 'empty' } | { kind: 'missing' };

/** One lookup per request, shared by the metadata and the page. */
const loadDigest = cache(async (date: string): Promise<Loaded> => {
  try {
    return { kind: 'digest', digest: await getDigest(date) };
  } catch (err) {
    if (err instanceof ValidationError) return { kind: 'missing' };
    if (err instanceof NotFoundError) {
      // Today with nothing to send yet is a normal morning, not a 404.
      return date === 'today' || date === istDateString() ? { kind: 'empty' } : { kind: 'missing' };
    }
    throw err;
  }
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const found = await loadDigest((await params).date);
  if (found.kind !== 'digest') return { title: 'Daily digest' };
  const d = found.digest;
  const title = `Top 5 for ${formatDigestDate(d.date)}`;
  const description = d.items
    .slice(0, 3)
    .map((i) => i.title)
    .join(' · ');
  return {
    title,
    description,
    alternates: { canonical: `/digest/${d.date}` },
    openGraph: {
      type: 'article',
      title: `TechPulse · ${title}`,
      description,
      url: `/digest/${d.date}`,
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function DigestPage({ params }: Params) {
  const found = await loadDigest((await params).date);
  if (found.kind === 'missing') notFound();
  if (found.kind === 'empty') return <EmptyDigest digestTime={getEnv().DIGEST_TIME} />;
  const d = found.digest;

  return (
    <article aria-labelledby="digest-title" className="mx-auto mt-6 max-w-2xl">
      <p className="font-mono text-xs text-muted">Daily digest</p>
      <h1 id="digest-title" className="mt-1 text-2xl font-semibold sm:text-3xl">
        Top 5 for {formatDigestDate(d.date)}
      </h1>
      {d.status === 'preview' && (
        <p className="mt-2 rounded-md bg-accent-soft px-3 py-2 text-sm">
          Preview: today’s digest is built at {getEnv().DIGEST_TIME} IST. Until then it follows the
          live Top 5.
        </p>
      )}

      <DigestShare digest={d} className="mt-5" />

      <ol className="mt-7 space-y-3">
        {d.items.map((item, i) => (
          <li
            key={item.clusterId}
            data-digest-item
            className="flex gap-3 rounded-lg border border-border bg-surface p-3"
          >
            <span className="font-mono text-lg leading-6 font-semibold text-accent-text">
              <span className="sr-only">Number </span>
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] leading-snug font-semibold">
                <Link href={storyPath(item.clusterId)} className="hover:underline">
                  {item.title}
                </Link>
              </h2>
              {item.hook && <p className="mt-1 text-sm text-muted">{item.hook}</p>}
              <p className="mt-2 flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-muted">
                <span>{CATEGORY_SHORT[item.category]}</span>
                <span aria-hidden>·</span>
                <span>
                  {item.sourceCount} {item.sourceCount === 1 ? 'source' : 'sources'}
                </span>
                <span aria-hidden>·</span>
                <ExternalLink
                  href={item.url}
                  className="underline underline-offset-2 hover:text-fg"
                >
                  Original
                </ExternalLink>
              </p>
            </div>
          </li>
        ))}
      </ol>

      {d.trendingTerms.length > 0 && (
        <p className="mt-5 flex flex-wrap items-center gap-2 text-sm">
          <TrendingUp aria-hidden className="size-4 text-accent-text" />
          <span className="text-muted">Trending:</span>
          {d.trendingTerms.map((term) => (
            <Link
              key={term}
              href={entityHref(term)}
              className="rounded-md px-2 py-0.5 text-xs ring-1 ring-border hover:text-accent-text"
            >
              {term}
            </Link>
          ))}
        </p>
      )}

      <details className="mt-6 rounded-lg border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm text-muted hover:text-fg">
          The message as it will look in WhatsApp
        </summary>
        <pre
          data-digest-text
          className="overflow-x-auto border-t border-border px-3 py-3 font-mono text-xs whitespace-pre-wrap"
        >
          {d.whatsappText}
        </pre>
      </details>

      <Link
        href="/digest"
        className="mt-6 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <Archive aria-hidden className="size-4" /> Past digests
      </Link>
    </article>
  );
}

function EmptyDigest({ digestTime }: { digestTime: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <p className="font-mono text-sm text-accent-text">Daily digest</p>
      <h1 className="mt-1 text-xl font-semibold">Nothing to send yet today</h1>
      <p className="mt-2 text-sm text-muted">
        The digest is built at {digestTime} IST from the Top 5. Once the first stories of the day
        are in, a preview shows up here.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <Link
          href="/"
          className="inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
        >
          Today’s stories
        </Link>
        <Link
          href="/digest"
          className="inline-flex min-h-9 items-center rounded-md border border-border px-4 text-sm hover:bg-surface-2"
        >
          Past digests
        </Link>
      </div>
    </div>
  );
}
