import { CATEGORY_SHORT, CATEGORY_SLUGS, type StoryCardData } from '@dailytea/core/shared';
import Link from 'next/link';
import { categoryHref, storyPath } from '@/lib/links';
import { cn } from '@/lib/utils';
import { FaviconStack } from './favicon-stack';
import { FilterLink } from './filter-link';
import { HotMeter } from './hot-meter';
import { StoryActions } from './share-buttons';
import { StoryImage } from './story-image';
import { TimeAgo } from './time-ago';
import { WhyHotChips } from './why-hot';

/**
 * One story in the feed (SPEC §8.2): outlets, headline, outlet · time · category, why-hot
 * chips, the hot meter, the picture and actions (Summarize, WhatsApp, Copy, Original).
 * `lead` is the top story of the feed: a bigger headline, under a wide picture when it has one.
 */
export function StoryCard({
  story,
  className,
  lead = false,
}: {
  story: StoryCardData;
  className?: string;
  lead?: boolean;
}) {
  const titleId = `story-${story.id}`;
  // The picture repeats the headline link for the pointer; keyboard and screen readers
  // get the headline only.
  const picture = (imageClass: string, eager = false) => (
    <Link href={storyPath(story.id)} tabIndex={-1} aria-hidden className="block shrink-0">
      <StoryImage story={story} className={imageClass} eager={eager} showLabel={lead} />
    </Link>
  );
  return (
    <article
      data-story-card
      aria-labelledby={titleId}
      className={cn(
        'rounded-xl border border-border bg-surface transition-colors hover:border-border-strong',
        'has-[a[data-card-link]:focus-visible]:border-accent',
        lead ? 'overflow-hidden' : 'p-3 sm:p-4',
        className,
      )}
    >
      {lead && story.image && picture('aspect-[2/1] w-full sm:aspect-[21/9]', true)}
      <div className={cn(lead && 'p-4 sm:p-5')}>
        <div className="flex gap-3 sm:gap-4">
          <div className="min-w-0 flex-1">
            <CardMeta story={story} />
            <h3
              id={titleId}
              className={cn(
                'mt-2 font-semibold text-balance',
                lead
                  ? 'line-clamp-3 text-xl leading-tight tracking-tight sm:text-2xl'
                  : 'line-clamp-3 text-[15px] leading-snug sm:text-base',
              )}
            >
              <Link data-card-link href={storyPath(story.id)} className="hover:underline">
                {story.title}
              </Link>
            </h3>
            {story.excerpt && (
              <p
                className={cn(
                  'mt-1.5 text-sm text-muted',
                  lead ? 'line-clamp-3 sm:text-[15px]' : 'line-clamp-2 hidden sm:block',
                )}
              >
                {story.excerpt}
              </p>
            )}
          </div>
          {!lead && picture('size-20 rounded-lg sm:h-24 sm:w-36')}
        </div>

        {(story.whyHot.length > 0 || story.hotDisplay > 0) && (
          <div className="mt-2.5 flex items-start gap-3">
            <WhyHotChips chips={story.whyHot} className="min-w-0 flex-1" />
            {story.hotDisplay > 0 && (
              <HotMeter value={story.hotDisplay} className="ml-auto mt-0.5" />
            )}
          </div>
        )}

        <StoryActions story={story} />
      </div>
    </article>
  );
}

/** Outlets · outlet · time, and the category chip in its own colour. */
function CardMeta({ story }: { story: StoryCardData }) {
  const slug = CATEGORY_SLUGS[story.category];
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
      <FaviconStack outlets={story.outlets} total={story.sourceCount} />
      <span className="min-w-0 truncate">{story.outlet || story.outletDomain}</span>
      <span aria-hidden>·</span>
      <TimeAgo iso={story.storyAt} className="shrink-0 font-mono" />
      <FilterLink
        href={categoryHref(story.category)}
        className="ml-auto inline-flex min-h-6 shrink-0 items-center gap-1.5 rounded-full px-2 font-mono text-[11px] text-[color:var(--cat)] ring-1 ring-[color:color-mix(in_srgb,var(--cat)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--cat)_12%,transparent)]"
        data-category={slug}
        data-cat={slug}
      >
        <span aria-hidden className="size-1.5 rounded-full bg-[color:var(--cat)]" />
        {CATEGORY_SHORT[story.category]}
      </FilterLink>
    </div>
  );
}

export function StoryCardSkeleton() {
  return (
    <div aria-hidden className="rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="flex gap-3 sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="size-4 animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-28 animate-pulse rounded bg-surface-2" />
            <div className="ml-auto h-3 w-12 animate-pulse rounded bg-surface-2" />
          </div>
          <div className="mt-3 h-4 w-11/12 animate-pulse rounded bg-surface-2" />
          <div className="mt-2 h-4 w-2/3 animate-pulse rounded bg-surface-2" />
        </div>
        <div className="size-20 shrink-0 animate-pulse rounded-lg bg-surface-2 sm:h-24 sm:w-36" />
      </div>
      <div className="mt-4 flex gap-2">
        <div className="h-5 w-32 animate-pulse rounded-full bg-surface-2" />
        <div className="h-5 w-24 animate-pulse rounded-full bg-surface-2" />
      </div>
    </div>
  );
}
