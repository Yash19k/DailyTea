'use client';

import { formatDigestDate, type DigestView } from '@techpulse/core/shared';
import { Check, Copy, MessageCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ShareButton } from './share-buttons';
import { useLastShared, type ShareTarget } from './share-flow';
import { TimeAgo } from './time-ago';

type DigestShareData = Pick<DigestView, 'date' | 'whatsappText' | 'postedAt' | 'postedVia'>;

const targetOf = (d: DigestShareData): ShareTarget => ({
  id: `digest-${d.date}`,
  title: `Top 5 for ${formatDigestDate(d.date)}`,
  url: '',
  sourceCount: 0,
  share: { hook: null, bullets: [] },
  text: d.whatsappText,
  recordUrl: `/api/digest/${d.date}/shared`,
});

/**
 * The digest page's giant "Send to WhatsApp" (SPEC §8.2, §10.2): the stored message goes
 * out inside the tap, then "Posted it to the group?" marks the digest (and its stories) as
 * shared, which also stops the optional bot from posting it again.
 */
export function DigestShare({
  digest,
  className,
}: {
  digest: DigestShareData;
  className?: string;
}) {
  const target = targetOf(digest);
  const posted = useLastShared(
    target.id,
    digest.postedAt ? { nickname: null, at: digest.postedAt } : null,
  );
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap gap-2">
        <ShareButton
          story={target}
          channel="whatsapp"
          data-digest-send
          className="min-h-14 flex-1 rounded-xl bg-accent px-6 text-lg font-semibold text-accent-fg hover:opacity-90 sm:flex-none"
        >
          <MessageCircle aria-hidden className="size-6" />
          Send to WhatsApp
        </ShareButton>
        <ShareButton
          story={target}
          channel="copy"
          className="min-h-14 rounded-xl border border-border bg-surface px-4 text-sm hover:bg-surface-2"
        >
          <Copy aria-hidden className="size-4" />
          Copy message
        </ShareButton>
      </div>
      {posted && (
        <p data-digest-posted className="flex items-center gap-1.5 text-xs text-ok">
          <Check aria-hidden className="size-3.5" />
          Posted to the group
          {digest.postedVia === 'bot' && !posted.nickname ? ' by the bot' : ''}
          {posted.nickname ? ` by ${posted.nickname}` : ''} · <TimeAgo iso={posted.at} />
        </p>
      )}
    </div>
  );
}
