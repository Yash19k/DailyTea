import { CARD_MAX_OUTLETS, type OutletRef } from '@techpulse/core/shared';
import { faviconSrc } from '@/lib/links';
import { cn } from '@/lib/utils';

/** Up to four overlapping outlet icons plus "+N" for the rest of the coverage. */
export function FaviconStack({
  outlets,
  total,
  className,
}: {
  outlets: readonly OutletRef[];
  total: number;
  className?: string;
}) {
  const shown = outlets.slice(0, CARD_MAX_OUTLETS);
  const extra = Math.max(0, total - shown.length);
  if (shown.length === 0) return null;
  const names = shown.map((o) => o.name).join(', ');
  return (
    <span className={cn('flex shrink-0 items-center', className)}>
      {shown.map((o, i) => (
        // eslint-disable-next-line @next/next/no-img-element -- 16 px icons from our own cached proxy; next/image would only add a resize hop
        <img
          key={o.domain}
          src={faviconSrc(o.domain)}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          decoding="async"
          className={cn(
            'relative size-4 rounded-[4px] bg-surface-2 ring-2 ring-surface',
            i > 0 && '-ml-1.5',
          )}
          style={{ zIndex: shown.length - i }}
        />
      ))}
      {extra > 0 && (
        <span aria-hidden className="ml-1 font-mono text-[11px] text-muted">
          +{extra}
        </span>
      )}
      <span className="sr-only">{`Sources: ${names}${extra ? ` and ${extra} more` : ''}.`}</span>
    </span>
  );
}
