import type { TopPick, Top5 } from '@techpulse/core/shared';
import { Copy, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { storyPath } from '@/lib/links';
import { FaviconStack } from './favicon-stack';
import { ShareButton, SharedNote } from './share-buttons';
import { TimeAgo } from './time-ago';

/**
 * "Top 5 to share today" (SPEC §8.2): swipeable cards on phones, a grid on wider screens.
 * The share picker's latest snapshot (or, before it has run today, the hottest eligible
 * stories). "Send to WhatsApp" opens WhatsApp with the formatted message in one tap.
 */
export function Top5Strip({ top5 }: { top5: Top5 }) {
  if (top5.picks.length === 0) return null;
  // The list is `relative` so the cards' visually hidden (absolute) text is clipped by it:
  // otherwise it sits ~1,200 px to the right and phones let the whole page pan sideways.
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
      <ol className="no-scrollbar relative -mx-4 mt-2.5 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0">
        {top5.picks.map((pick) => (
          <Top5Card key={pick.story.id} pick={pick} />
        ))}
      </ol>
    </section>
  );
}

function Top5Card({ pick }: { pick: TopPick }) {
  const { story, rank, hook, lastShared } = pick;
  // The snapshot's hook is the one the picker chose for this list.
  const target = { ...story, share: { ...story.share, hook: hook ?? story.share.hook } };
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
        <SharedNote id={story.id} server={lastShared} className="mt-1" />
        <div className="mt-2.5 flex gap-1.5">
          <ShareButton
            story={target}
            channel="whatsapp"
            className="min-h-10 flex-1 rounded-md bg-accent px-2 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            <MessageCircle aria-hidden className="size-4" />
            Send to WhatsApp
          </ShareButton>
          <ShareButton
            story={target}
            channel="copy"
            aria-label="Copy message"
            title="Copy message"
            className="min-h-10 w-10 shrink-0 rounded-md border border-border text-muted hover:bg-surface-2 hover:text-fg"
          >
            <Copy aria-hidden className="size-4" />
          </ShareButton>
        </div>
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
            className="h-48 w-[78%] shrink-0 animate-pulse rounded-lg border border-border bg-surface sm:w-[44%] md:w-auto"
          />
        ))}
      </div>
    </div>
  );
}
