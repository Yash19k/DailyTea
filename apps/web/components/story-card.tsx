import { CATEGORY_SHORT, CATEGORY_SLUGS, type StoryCardData } from '@techpulse/core/shared';
import Link from 'next/link';
import { categoryHref, storyPath } from '@/lib/links';
import { cn } from '@/lib/utils';
import { CopyLinkButton } from './copy-link-button';
import { ExternalLink } from './external-link';
import { FaviconStack } from './favicon-stack';
import { FilterLink } from './filter-link';
import { HotMeter } from './hot-meter';
import { TimeAgo } from './time-ago';
import { WhyHotChips } from './why-hot';

/**
 * One story in the feed (SPEC §8.2): outlets, headline, outlet · time · category, why-hot
 * chips, the hot meter, and actions. Summarize and WhatsApp arrive in Phase 6.
 */
export function StoryCard({ story, className }: { story: StoryCardData; className?: string }) {
  const titleId = `story-${story.id}`;
  return (
    <article
      data-story-card
      aria-labelledby={titleId}
      className={cn(
        'rounded-lg border border-border bg-surface p-3 transition-colors hover:border-border-strong sm:p-4',
        'has-[a[data-card-link]:focus-visible]:border-accent',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
        <FaviconStack outlets={story.outlets} total={story.sourceCount} />
        <span className="min-w-0 truncate">{story.outlet || story.outletDomain}</span>
        <span aria-hidden>·</span>
        <TimeAgo iso={story.storyAt} className="shrink-0 font-mono" />
        <FilterLink
          href={categoryHref(story.category)}
          className="ml-auto inline-flex min-h-6 shrink-0 items-center rounded px-1.5 font-mono text-[11px] text-muted ring-1 ring-border hover:text-fg"
          data-category={CATEGORY_SLUGS[story.category]}
        >
          {CATEGORY_SHORT[story.category]}
        </FilterLink>
      </div>

      <h3 id={titleId} className="mt-2 line-clamp-2 text-[15px] leading-snug font-semibold">
        <Link data-card-link href={storyPath(story.id)} className="hover:underline">
          {story.title}
        </Link>
      </h3>

      {story.excerpt && (
        <p className="mt-1 line-clamp-2 hidden text-sm text-muted sm:block">{story.excerpt}</p>
      )}

      {(story.whyHot.length > 0 || story.hotDisplay > 0) && (
        <div className="mt-2.5 flex items-start gap-3">
          <WhyHotChips chips={story.whyHot} className="min-w-0 flex-1" />
          {story.hotDisplay > 0 && <HotMeter value={story.hotDisplay} className="ml-auto mt-0.5" />}
        </div>
      )}

      <div className="mt-2 -mb-1 flex items-center gap-1">
        {story.url && (
          <ExternalLink
            href={story.url}
            className="min-h-8 rounded-md px-2 text-xs text-muted hover:bg-surface-2 hover:text-fg"
          >
            Original
          </ExternalLink>
        )}
        <CopyLinkButton storyId={story.id} url={story.url} />
      </div>
    </article>
  );
}

export function StoryCardSkeleton() {
  return (
    <div aria-hidden className="rounded-lg border border-border bg-surface p-3 sm:p-4">
      <div className="flex items-center gap-2">
        <div className="size-4 animate-pulse rounded bg-surface-2" />
        <div className="h-3 w-28 animate-pulse rounded bg-surface-2" />
        <div className="ml-auto h-3 w-12 animate-pulse rounded bg-surface-2" />
      </div>
      <div className="mt-3 h-4 w-11/12 animate-pulse rounded bg-surface-2" />
      <div className="mt-2 h-4 w-2/3 animate-pulse rounded bg-surface-2" />
      <div className="mt-4 flex gap-2">
        <div className="h-5 w-32 animate-pulse rounded-full bg-surface-2" />
        <div className="h-5 w-24 animate-pulse rounded-full bg-surface-2" />
      </div>
    </div>
  );
}
