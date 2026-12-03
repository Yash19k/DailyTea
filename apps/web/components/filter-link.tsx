'use client';

import { usePathname, useRouter } from 'next/navigation';
import type { ComponentProps, MouseEvent } from 'react';

/**
 * A plain link to a feed URL (works without JavaScript). On the home page a click only
 * swaps the URL with `history.pushState`: the feed reads `useSearchParams` and fetches
 * from /api/feed, so the server page isn't rendered again.
 */
export function FilterLink({
  href,
  active,
  onClick,
  children,
  ...rest
}: ComponentProps<'a'> & { href: string; active?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();

  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    if (pathname !== '/') {
      router.push(href);
      return;
    }
    window.history.pushState(null, '', href);
    // Start the new list from the top when the controls sit stuck above the old one.
    const feed = document.getElementById('feed');
    if (feed && feed.getBoundingClientRect().top < 0) feed.scrollIntoView({ block: 'start' });
  }

  return (
    <a {...rest} href={href} aria-current={active ? 'true' : undefined} onClick={handleClick}>
      {children}
    </a>
  );
}
