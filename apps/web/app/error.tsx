'use client';

import Link from 'next/link';

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div role="alert" className="mx-auto mt-16 max-w-md text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">
        We couldn’t load this page. If the site was idle, the database may still be waking up: try
        again in a few seconds.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <button
          type="button"
          onClick={reset}
          className="inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
        >
          Try again
        </button>
        <Link
          href="/"
          className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-4 text-sm"
        >
          Home
        </Link>
      </div>
    </div>
  );
}
