import { Activity } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { NotificationsButton } from './notifications';
import { SearchField, SearchForm } from './search-form';
import { SiteNav } from './site-nav';
import { ThemeToggle } from './theme-toggle';
import { TimeAgo } from './time-ago';

/** Logo, "Updated 3m ago", search, notifications, the theme toggle and the sections (SPEC §8.2). */
export function SiteHeader({ updatedAt }: { updatedAt: string | null }) {
  const searchClass = 'order-last w-full sm:order-none sm:ml-auto sm:w-64';
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3">
        <Link
          href="/"
          className="flex min-h-9 items-center gap-2 text-[17px] font-semibold tracking-tight"
        >
          <Activity aria-hidden className="size-5 text-accent-text" strokeWidth={2.5} />
          TechPulse
        </Link>
        {updatedAt && (
          <p className="font-mono text-[11px] text-muted">
            Updated <TimeAgo iso={updatedAt} />
          </p>
        )}
        <Suspense fallback={<SearchField className={searchClass} />}>
          <SearchForm className={searchClass} />
        </Suspense>
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <NotificationsButton />
          <ThemeToggle />
        </div>
      </div>
      <SiteNav />
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-6 text-xs text-muted">
        <span>TechPulse · the AI &amp; tech stories worth sharing</span>
        <Link href="/about" className="underline underline-offset-2 hover:text-fg">
          About &amp; sources
        </Link>
        <Link href="/about#ranking" className="underline underline-offset-2 hover:text-fg">
          How ranking works
        </Link>
        <span className="hidden sm:inline">
          Keys: <kbd className="font-mono">j</kbd>/<kbd className="font-mono">k</kbd> move ·{' '}
          <kbd className="font-mono">/</kbd> search
        </span>
      </div>
    </footer>
  );
}
