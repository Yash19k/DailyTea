import Link from 'next/link';

export default function DigestNotFound() {
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <p className="font-mono text-sm text-accent-text">404</p>
      <h1 className="mt-1 text-xl font-semibold">No digest for that day</h1>
      <p className="mt-2 text-sm text-muted">
        Digests are kept from the day TechPulse started, one per day with a Top 5. Check the date,
        or pick one from the archive.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <Link
          href="/digest/today"
          className="inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
        >
          Today’s digest
        </Link>
        <Link
          href="/digest"
          className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-4 text-sm"
        >
          Past digests
        </Link>
      </div>
    </div>
  );
}
