import { cn } from '@/lib/utils';

/** Hot score 0–100 (percentile among today's stories); the top decile glows. */
export function HotMeter({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const hot = v >= 90;
  return (
    <span
      role="meter"
      aria-label="Hot score"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
      title="Hot score: how this story ranks against today's other stories (0–100)"
      className={cn('inline-flex items-center gap-1.5', className)}
    >
      <span aria-hidden className="relative h-1.5 w-10 overflow-hidden rounded-full bg-border">
        <span
          className={cn('absolute inset-y-0 left-0 rounded-full', hot ? 'bg-accent' : 'bg-muted')}
          style={{ width: `${v}%` }}
        />
      </span>
      <span
        aria-hidden
        className={cn(
          'w-6 font-mono text-xs tabular-nums',
          hot ? 'font-semibold text-accent-text' : 'text-muted',
        )}
      >
        {v}
      </span>
    </span>
  );
}
