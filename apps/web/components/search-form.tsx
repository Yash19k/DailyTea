'use client';

import { defaultWindowFor, FEED_QUERY_MAX } from '@techpulse/core/shared';
import { Search } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { feedHref } from '@/lib/links';
import { cn } from '@/lib/utils';

/** Header search (`/` focuses it). Works as a plain GET form without JavaScript. */
export function SearchForm({ className }: { className?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const current = pathname === '/' ? (searchParams.get('q') ?? '') : '';
  const [value, setValue] = useState(current);
  // Follow the URL when it changes underneath us (Clear, back/forward).
  const [synced, setSynced] = useState(current);
  if (current !== synced) {
    setSynced(current);
    setValue(current);
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = value.trim();
    const href = q ? feedHref({ q, window: defaultWindowFor(q), sort: 'hot' }) : '/';
    if (pathname === '/') window.history.pushState(null, '', href);
    else router.push(href);
  }

  return (
    <SearchField
      className={className}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onSubmit={submit}
    />
  );
}

/** The form itself; without handlers it is the server-rendered fallback. */
export function SearchField({
  className,
  value,
  onChange,
  onSubmit,
}: {
  className?: string;
  value?: string;
  onChange?: (e: ChangeEvent<HTMLInputElement>) => void;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form
      role="search"
      action="/"
      method="get"
      onSubmit={onSubmit}
      className={cn('relative', className)}
    >
      <label htmlFor="site-search" className="sr-only">
        Search stories
      </label>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
      />
      <input
        id="site-search"
        name="q"
        type="search"
        value={onChange ? value : undefined}
        defaultValue={onChange ? undefined : value}
        onChange={onChange}
        placeholder="Search stories"
        maxLength={FEED_QUERY_MAX}
        autoComplete="off"
        enterKeyHint="search"
        className="h-9 w-full rounded-md border border-border bg-surface pr-8 pl-8 text-sm text-fg placeholder:text-muted focus:border-border-strong"
      />
      <kbd
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-border px-1.5 font-mono text-[10px] text-muted sm:block"
      >
        /
      </kbd>
    </form>
  );
}
