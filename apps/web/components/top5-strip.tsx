import type { TopPick, Top5 } from '@techpulse/core/shared';
import Link from 'next/link';
import { storyPath } from '@/lib/links';
import { FaviconStack } from './favicon-stack';
import { TimeAgo } from './time-ago';

/**
 * "Top 5 to share today" (SPEC §8.2): swipeable cards on phones, a grid on wider screens.
 * Until the share picker runs (Phase 6) this is the hottest eligible stories. The Send to
 * WhatsApp button arrives with the share flow.
 */
export function Top5Strip({ top5 }: { top5: Top5 }) {
  if (top5.picks.length === 0) return null;
  return (
    <section aria-labelledby="top5-title" className="mt-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="top5-title" className="text-sm font-semibold tracking-wide uppercase">
          Top 5 to share today
        </h2>
        <p className="text-xs text-muted">
          {top5.basis === 'picks' ? 'Picked for the group' : 'Hottest right now'}
        </p>
      </div>
      <ol className="no-scrollbar -mx-4 mt-2.5 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0">
        {top5.picks.map((pick) => (
          <Top5Card key={pick.story.id} pick={pick} />
        ))}
      </ol>
    </section>
  );
}

function Top5Card({ pick }: { pick: TopPick }) {
  const { story, rank, hook, lastShared } = pick;
  return (
    <li className="w-[78%] shrink-0 snap-start sm:w-[44%] md:w-auto">
      <article
        data-story-card
        aria-labelledby={`top5-${story.id}`}
        className="flex h-full flex-col rounded-lg border border-border bg-surface p-3 has-[a[data-card-link]:focus-visible]:border-accent"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-lg leading-none font-semibold text-accent-text">
            <span className="sr-only">Rank </span>
            {rank}
          </span>
          <FaviconStack outlets={story.outlets} total={story.sourceCount} />
        </div>
        <h3
          id={`top5-${story.id}`}
          className="mt-2 line-clamp-4 text-sm leading-snug font-semibold"
        >
          <Link data-card-link href={storyPath(story.id)} className="hover:underline">
            {story.title}
          </Link>
        </h3>
        {hook && <p className="mt-1.5 line-clamp-2 text-xs text-muted">{hook}</p>}
        <p className="mt-auto pt-3 font-mono text-[11px] text-muted">
          {story.sourceCount} {story.sourceCount === 1 ? 'source' : 'sources'} ·{' '}
          <TimeAgo iso={story.storyAt} />
        </p>
        {lastShared && (
          <p className="mt-1 text-[11px] text-ok">
            Shared{lastShared.nickname ? ` by ${lastShared.nickname}` : ''} ·{' '}
            <TimeAgo iso={lastShared.at} />
          </p>
        )}
      </article>
    </li>
  );
}

export function Top5Skeleton() {
  return (
    <div aria-hidden className="mt-5">
      <div className="h-4 w-44 animate-pulse rounded bg-surface-2" />
      <div className="-mx-4 mt-2.5 flex gap-3 overflow-hidden px-4 md:mx-0 md:grid md:grid-cols-5 md:px-0">
        {Array.from({ length: 5 }, (_, i) => (
          <div
            key={i}
            className="h-36 w-[78%] shrink-0 animate-pulse rounded-lg border border-border bg-surface sm:w-[44%] md:w-auto"
          />
        ))}
      </div>
    </div>
  );
}
