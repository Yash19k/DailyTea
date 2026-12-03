'use client';

import { formatIstDateTime, timeAgo } from '@techpulse/core/shared';
import { useNow } from './providers';

/** "3h ago", with the exact IST time on hover and in `dateTime`. */
export function TimeAgo({ iso, className }: { iso: string; className?: string }) {
  const now = useNow();
  return (
    <time dateTime={iso} title={formatIstDateTime(iso)} className={className}>
      {timeAgo(iso, now)}
    </time>
  );
}
