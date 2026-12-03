'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const SECTIONS = [
  { href: '/', label: 'Feed', match: (p: string) => p === '/' },
  { href: '/digest', label: 'Digest', match: (p: string) => p.startsWith('/digest') },
  { href: '/trends', label: 'Trends', match: (p: string) => p.startsWith('/trends') },
  { href: '/group', label: 'Group', match: (p: string) => p.startsWith('/group') },
  { href: '/quiz', label: 'Quiz', match: (p: string) => p.startsWith('/quiz') },
] as const;

/** The site's sections. A plain row that scrolls sideways on narrow phones. */
export function SiteNav() {
  const pathname = usePathname() ?? '/';
  return (
    <nav aria-label="Sections" className="mx-auto max-w-4xl px-4">
      {/* `relative`: an overflow box only clips positioned children when it is positioned. */}
      <ul className="relative -mb-px flex gap-1 overflow-x-auto">
        {SECTIONS.map((s) => {
          const active = s.match(pathname);
          return (
            <li key={s.href} className="shrink-0">
              <Link
                href={s.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-10 items-center border-b-2 px-2.5 text-sm',
                  active
                    ? 'border-accent font-medium text-fg'
                    : 'border-transparent text-muted hover:text-fg',
                )}
              >
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
