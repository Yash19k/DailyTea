import { BRAND_INK, BRAND_ORANGE, MARK_CUP, MARK_STROKES, TILE_RADIUS } from './brand-mark';

export { BRAND_INK, BRAND_ORANGE } from './brand-mark';

/** The DailyTea mark as an inline SVG (drawing in brand-mark.ts). */
export function BrandMark({
  className,
  size,
  tile = BRAND_ORANGE,
  ink = BRAND_INK,
  rounded = true,
}: {
  className?: string;
  /** Pixel size, for next/og (Satori needs it); in the page CSS sizes it. */
  size?: number;
  /** Tile colour; `null` draws the glyph alone. */
  tile?: string | null;
  ink?: string;
  /** Rounded tile corners (maskable icons are cropped by the OS, so they use a square). */
  rounded?: boolean;
}) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" width={size} height={size} className={className}>
      {tile && <rect width="32" height="32" rx={rounded ? TILE_RADIUS : 0} fill={tile} />}
      <path d={MARK_CUP} fill={ink} />
      {MARK_STROKES.map((s) => (
        <path
          key={s.d}
          d={s.d}
          fill="none"
          stroke={ink}
          strokeWidth={s.width}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
