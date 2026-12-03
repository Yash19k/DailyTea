/**
 * The DailyTea mark: a steaming cup on a saucer, drawn with strokes in a 32 × 32 box.
 * app/icon.svg repeats these paths (a static file can't import them).
 */
export const MARK_PATHS = [
  'M12.5 4.5c-1.3 1.3 1.3 2.5 0 3.8',
  'M17.5 4.5c-1.3 1.3 1.3 2.5 0 3.8',
  'M7 12.5h15v4.5a7.5 7.5 0 0 1-15 0z',
  'M22 14h1.5a3 3 0 0 1 0 6H21.5',
  'M5 27.5h19',
];

export function BrandMark({
  className,
  size,
  stroke = 'currentColor',
}: {
  className?: string;
  /** Pixel size, for next/og (Satori needs it); in the page CSS sizes it. */
  size?: number;
  stroke?: string;
}) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" width={size} height={size} className={className}>
      {MARK_PATHS.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
