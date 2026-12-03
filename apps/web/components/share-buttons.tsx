'use client';

import type { LastShared, StoryCardData } from '@techpulse/core/shared';
import { Copy, MessageCircle, Sparkles } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { ExternalLink } from './external-link';
import { ReactionBar } from './reactions';
import { useLastShared, useShareFlow, type ShareChannel, type ShareTarget } from './share-flow';
import { SummaryPanel } from './summary-panel';
import { TimeAgo } from './time-ago';

/** A button that runs the share flow for one story (WhatsApp or Copy). */
export function ShareButton({
  story,
  channel,
  className,
  children,
  ...rest
}: Omit<ComponentProps<'button'>, 'onClick'> & { story: ShareTarget; channel: ShareChannel }) {
  const { share } = useShareFlow();
  return (
    <button
      type="button"
      data-action={channel}
      {...rest}
      onClick={() => share(story, channel)}
      className={cn('inline-flex items-center justify-center gap-1.5', className)}
    >
      {children}
    </button>
  );
}

/** "Shared by Riya · 2h ago": this page's own share first, else the server's. */
export function SharedNote({
  id,
  server,
  className,
}: {
  id: string;
  server: LastShared | null;
  className?: string;
}) {
  const last = useLastShared(id, server);
  if (!last) return null;
  return (
    <p data-shared-note className={cn('text-[11px] text-ok', className)}>
      Shared{last.nickname ? ` by ${last.nickname}` : ''} · <TimeAgo iso={last.at} />
    </p>
  );
}

const ACTION =
  'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted hover:bg-surface-2 hover:text-fg';

/** A feed card's actions: Summarize (inline tabs), WhatsApp, Copy, Original. */
export function StoryActions({ story }: { story: StoryCardData }) {
  const [open, setOpen] = useState(false);
  const panelId = `summary-${story.id}`;
  return (
    <>
      <div className="mt-2 -mb-1 flex flex-wrap items-center gap-x-1">
        <button
          type="button"
          data-action="summarize"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((v) => !v)}
          className={cn(ACTION, open && 'bg-surface-2 text-fg')}
        >
          <Sparkles aria-hidden className="size-3.5" />
          Summarize
        </button>
        <ShareButton
          story={story}
          channel="whatsapp"
          aria-label="Send to WhatsApp"
          className={ACTION}
        >
          <MessageCircle aria-hidden className="size-3.5" />
          WhatsApp
        </ShareButton>
        <ShareButton story={story} channel="copy" aria-label="Copy message" className={ACTION}>
          <Copy aria-hidden className="size-3.5" />
          Copy
        </ShareButton>
        {story.url && (
          <ExternalLink href={story.url} className={ACTION}>
            Original
          </ExternalLink>
        )}
        <ReactionBar storyId={story.id} counts={story.reactions} compact className="ml-auto" />
      </div>
      {open && (
        <SummaryPanel id={panelId} storyId={story.id} url={story.url} autoLoad className="mt-2.5" />
      )}
    </>
  );
}
