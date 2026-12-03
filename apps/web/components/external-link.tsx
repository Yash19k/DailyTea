import { ArrowUpRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Outbound link to a publisher: new tab, announced as such, with a ↗ marker. */
export function ExternalLink({
  href,
  className,
  children,
  icon = true,
  ...rest
}: ComponentProps<'a'> & { href: string; icon?: boolean }) {
  return (
    <a
      {...rest}
      href={href}
      target="_blank"
      rel="noopener"
      className={cn('inline-flex items-center gap-1', className)}
    >
      {children}
      {icon && <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
