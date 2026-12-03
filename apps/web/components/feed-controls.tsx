'use client';

import {
  CATEGORIES,
  CATEGORY_SHORT,
  CATEGORY_SLUGS,
  FEED_SORT_LABELS,
  FEED_SORTS,
  FEED_WINDOWS,
  parseFeedFilters,
  type FeedFilters,
} from '@techpulse/core/shared';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { feedHref } from '@/lib/links';
import { cn } from '@/lib/utils';
import { FilterLink } from './filter-link';

/** Sticky category tabs, then time window and sort (SPEC §8.2). */
export function FeedControls() {
  const filters = parseFeedFilters(useSearchParams());
  const href = (patch: Partial<FeedFilters>) => feedHref({ ...filters, ...patch });

  return (
    <div className="sticky top-0 z-20 -mx-4 border-b border-border bg-bg/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-bg/80">
      <nav aria-label="Categories">
        <ul className="no-scrollbar relative -mx-1 flex gap-1 overflow-x-auto px-1 py-2">
          <li>
            <Tab href={href({ category: undefined })} active={!filters.category}>
              All
            </Tab>
          </li>
          {CATEGORIES.map((c) => {
            const slug = CATEGORY_SLUGS[c];
            return (
              <li key={slug}>
                <Tab href={href({ category: slug })} active={filters.category === slug}>
                  {CATEGORY_SHORT[c]}
                </Tab>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <Segmented label="Time window">
          {FEED_WINDOWS.map((w) => (
            <Segment key={w} href={href({ window: w })} active={filters.window === w}>
              {w}
            </Segment>
          ))}
        </Segmented>
        <Segmented label="Sort by">
          {FEED_SORTS.map((s) => (
            <Segment key={s} href={href({ sort: s })} active={filters.sort === s}>
              {FEED_SORT_LABELS[s]}
            </Segment>
          ))}
        </Segmented>
      </div>
    </div>
  );
}

function Tab({ href, active, children }: { href: string; active: boolean; children: string }) {
  return (
    <FilterLink
      href={href}
      active={active}
      className={cn(
        'inline-flex min-h-8 items-center rounded-md px-2.5 text-sm whitespace-nowrap',
        active
          ? 'bg-accent-soft font-semibold text-accent-text'
          : 'text-muted hover:bg-surface-2 hover:text-fg',
      )}
    >
      {children}
    </FilterLink>
  );
}

function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-md border border-border bg-surface p-0.5"
    >
      {children}
    </div>
  );
}

function Segment({ href, active, children }: { href: string; active: boolean; children: string }) {
  return (
    <FilterLink
      href={href}
      active={active}
      className={cn(
        'inline-flex min-h-7 items-center rounded px-2.5 font-mono text-xs',
        active ? 'bg-surface-2 font-semibold text-fg' : 'text-muted hover:text-fg',
      )}
    >
      {children}
    </FilterLink>
  );
}
