/**
 * The DailyTea mark: a cup whose steam is a pair of signal waves (tea + news radar),
 * filled, on an orange tile, in a 32 × 32 box. Filled shapes stay legible as a 16 px
 * favicon. app/icon.svg repeats this drawing (a static file can't import it);
 * brand.test.ts keeps the two in step. (Plain .ts so tests can import it without JSX.)
 */
export const BRAND_ORANGE = '#ff7a1a';
export const BRAND_INK = '#0a0a0b';

/** The cup body (filled). */
export const MARK_CUP = 'M5.5 14h17.5v3a8.75 8.75 0 0 1-17.5 0z';
/** Handle and the two waves (stroked, round caps). */
export const MARK_STROKES = [
  { d: 'M23 16h1.2a3.3 3.3 0 0 1 0 6.6h-2.6', width: 2.8 },
  { d: 'M11.4 10.2a4.6 4.6 0 0 1 6.2 0M7.9 6.7a9.6 9.6 0 0 1 13.2 0', width: 2.9 },
] as const;
export const TILE_RADIUS = 7.5;
