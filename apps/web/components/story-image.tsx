'use client';

import { CATEGORY_SHORT, CATEGORY_SLUGS, type StoryCardData } from '@dailytea/core/shared';
import { useState } from 'react';
import { faviconSrc } from '@/lib/links';
import { cn } from '@/lib/utils';

/**
 * A story's picture: the covering outlet's own thumbnail (SPEC §8.3), loaded straight from
 * the outlet without a referrer (no proxy: /_next/image would become an open proxy). When
 * there is none, or it fails to load, a tile in the category's hue with the outlet's icon
 * takes its place, so every card keeps the same shape. The box's size comes from
 * `className`; the picture covers it.
 */
export function StoryImage({
  story,
  className,
  eager = false,
  showLabel = true,
}: {
  story: Pick<StoryCardData, 'image' | 'category' | 'outletDomain' | 'outlet'>;
  className?: string;
  /** Above the fold (the lead story): load at once instead of lazily. */
  eager?: boolean;
  /** The fallback names the category (off for small thumbnails). */
  showLabel?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const image = failed ? null : story.image;
  return (
    <div
      data-cat={CATEGORY_SLUGS[story.category]}
      className={cn('relative shrink-0 overflow-hidden bg-surface-2', className)}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- outlet thumbnails are shown as-is; next/image would need remotePatterns (an open proxy)
        <img
          src={image.url}
          alt=""
          referrerPolicy="no-referrer"
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <div aria-hidden className="cat-wash absolute inset-0 flex items-center justify-center">
          {story.outletDomain && (
            // eslint-disable-next-line @next/next/no-img-element -- 32 px icon from our own favicon route
            <img
              src={faviconSrc(story.outletDomain)}
              alt=""
              width={32}
              height={32}
              loading="lazy"
              decoding="async"
              className="size-8 rounded-md bg-surface opacity-90 shadow-sm ring-1 ring-border"
            />
          )}
          {showLabel && (
            <span className="absolute bottom-2 left-2.5 font-mono text-[10px] tracking-wide text-[color:var(--cat)] uppercase">
              {CATEGORY_SHORT[story.category]}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
