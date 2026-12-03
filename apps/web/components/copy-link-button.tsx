'use client';

import { Check, Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { storyPath } from '@/lib/links';
import { cn } from '@/lib/utils';
import { useSiteConfig } from './site-config';

/** Copies the original article's link (or the story page's, per SHARE_LINK_TARGET). */
export function CopyLinkButton({
  storyId,
  url,
  className,
  label = 'Copy link',
}: {
  storyId: string;
  url: string;
  className?: string;
  label?: string;
}) {
  const { shareLinkTarget } = useSiteConfig();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    const link =
      shareLinkTarget === 'story' || !url
        ? new URL(storyPath(storyId), window.location.origin).href
        : url;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      window.prompt('Copy this link:', link);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={copy}
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted hover:bg-surface-2 hover:text-fg',
          className,
        )}
      >
        {copied ? (
          <Check aria-hidden className="size-3.5 text-ok" />
        ) : (
          <Link2 aria-hidden className="size-3.5" />
        )}
        {copied ? 'Copied' : label}
      </button>
      <span role="status" className="sr-only">
        {copied ? 'Link copied' : ''}
      </span>
    </>
  );
}
