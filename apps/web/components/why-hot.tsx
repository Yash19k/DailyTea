import { cn } from '@/lib/utils';

/** SPEC §6.2: up to three "why it's hot" chips, most significant first. */
export function WhyHotChips({
  chips,
  className,
}: {
  chips: readonly string[];
  className?: string;
}) {
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Why it's hot" className={cn('flex flex-wrap gap-1.5', className)}>
      {chips.slice(0, 3).map((chip) => (
        <li
          key={chip}
          className="rounded-full border border-border bg-surface-2 px-2 py-0.5 font-mono text-[11px] leading-5 text-muted"
        >
          {chip}
        </li>
      ))}
    </ul>
  );
}
