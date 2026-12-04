'use client';

import {
  CATEGORY_SHORT,
  categoryFromSlug,
  feedFiltersKey,
  parseFeedFilters,
  type FeedFilters,
  type FeedPage,
  type StoryCardData,
} from '@dailytea/core/shared';
import { keepPreviousData, useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef } from 'react';
import { feedApiUrl, feedHref } from '@/lib/links';
import { cn } from '@/lib/utils';
import { FilterLink } from './filter-link';
import { StoryCard, StoryCardSkeleton } from './story-card';

const WINDOW_LABELS: Record<FeedFilters['window'], string> = {
  '6h': 'last 6 hours',
  '24h': 'last 24 hours',
  '7d': 'last 7 days',
};

async function fetchFeedPage(
  filters: FeedFilters,
  cursor: string | null,
  signal: AbortSignal,
): Promise<FeedPage> {
  const res = await fetch(feedApiUrl(filters, cursor), { signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  }
  return (await res.json()) as FeedPage;
}

/**
 * The story list: the server renders page one, filters come from the URL, later pages
 * load as you scroll (or with the "Load more" button).
 */
export function Feed({
  initialPage,
  initialKey,
  renderedAt,
}: {
  initialPage: FeedPage;
  initialKey: string;
  renderedAt: number;
}) {
  const searchParams = useSearchParams();
  const filters = useMemo(() => parseFeedFilters(searchParams), [searchParams]);
  const key = feedFiltersKey(filters);

  const query = useInfiniteQuery({
    queryKey: ['feed', key],
    queryFn: ({ pageParam, signal }) => fetchFeedPage(filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: FeedPage) => last.nextCursor,
    initialData: (): InfiniteData<FeedPage, string | null> | undefined =>
      key === initialKey ? { pages: [initialPage], pageParams: [null] } : undefined,
    initialDataUpdatedAt: renderedAt,
    placeholderData: keepPreviousData,
  });

  const stories = useMemo(() => {
    const seen = new Set<string>();
    const out: StoryCardData[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const s of page.items) {
        if (seen.has(s.id)) continue; // scores move between page loads
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }, [query.data]);

  const switching = query.isPlaceholderData;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const canLoadMore = hasNextPage && !switching;

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !canLoadMore || isFetchingNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void fetchNextPage();
      },
      { rootMargin: '800px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canLoadMore, isFetchingNextPage, fetchNextPage]);

  const category = categoryFromSlug(filters.category);
  const scope = [
    filters.q ? `matching “${filters.q}”` : null,
    filters.entity ? `about ${filters.entity}` : null,
    category ? `in ${CATEGORY_SHORT[category]}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="mt-3">
      {(filters.q || filters.entity) && (
        <p className="mb-3 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <span>
            Stories {scope}, {WINDOW_LABELS[filters.window]}
          </span>
          <FilterLink
            href={feedHref({ window: '24h', sort: 'hot' })}
            className="text-fg underline underline-offset-2"
          >
            Clear
          </FilterLink>
        </p>
      )}

      <p role="status" className="sr-only">
        {switching ? 'Loading stories…' : query.data ? `${stories.length} stories shown` : ''}
      </p>

      {query.isError && !query.data ? (
        <div role="alert" className="rounded-lg border border-border bg-surface p-6 text-center">
          <p className="font-medium">Couldn’t load stories.</p>
          <p className="mt-1 text-sm text-muted">{query.error.message}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-3 inline-flex min-h-9 items-center rounded-md bg-accent px-3 text-sm font-medium text-accent-fg"
          >
            Try again
          </button>
        </div>
      ) : !query.data ? (
        <div className="space-y-3">
          {Array.from({ length: 6 }, (_, i) => (
            <StoryCardSkeleton key={i} />
          ))}
        </div>
      ) : stories.length === 0 ? (
        <EmptyState filters={filters} scope={scope} />
      ) : (
        <ol
          aria-busy={switching}
          className={cn('space-y-3 transition-opacity', switching && 'opacity-50')}
        >
          {stories.map((story, i) => (
            <li key={story.id}>
              {/* The top story leads (not in search results). */}
              <StoryCard story={story} lead={i === 0 && !filters.q} />
            </li>
          ))}
        </ol>
      )}

      <div ref={sentinel} />
      {canLoadMore && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
            className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-4 text-sm text-muted hover:text-fg disabled:opacity-60"
          >
            {isFetchingNextPage ? 'Loading…' : 'Load more stories'}
          </button>
        </div>
      )}
      {query.data && !hasNextPage && stories.length > 0 && !switching && (
        <p className="mt-6 text-center text-xs text-muted">
          That’s every story from the {WINDOW_LABELS[filters.window]}.
          {filters.window !== '7d' && (
            <>
              {' '}
              <FilterLink
                href={feedHref({ ...filters, window: '7d' })}
                className="text-fg underline underline-offset-2"
              >
                Look back 7 days
              </FilterLink>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function EmptyState({ filters, scope }: { filters: FeedFilters; scope: string }) {
  const narrowed = Boolean(filters.category || filters.q || filters.entity);
  return (
    <div className="rounded-lg border border-dashed border-border-strong p-8 text-center">
      <p className="font-medium">
        No stories {scope ? `${scope} ` : ''}in the {WINDOW_LABELS[filters.window]}.
      </p>
      <div className="mt-3 flex flex-wrap justify-center gap-2 text-sm">
        {filters.window !== '7d' && (
          <FilterLink
            href={feedHref({ ...filters, window: '7d' })}
            className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-3 hover:bg-surface-2"
          >
            Look back 7 days
          </FilterLink>
        )}
        {narrowed && (
          <FilterLink
            href={feedHref({ window: '24h', sort: 'hot' })}
            className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-3 hover:bg-surface-2"
          >
            Show all stories
          </FilterLink>
        )}
      </div>
    </div>
  );
}
