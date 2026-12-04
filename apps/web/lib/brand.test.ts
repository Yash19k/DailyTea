import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_INK, BRAND_ORANGE, MARK_CUP, MARK_STROKES, TILE_RADIUS } from './brand-mark';

describe('app/icon.svg', () => {
  const svg = readFileSync(new URL('../app/icon.svg', import.meta.url), 'utf8');

  it('draws the same mark as BrandMark', () => {
    expect(svg).toContain(`d="${MARK_CUP}"`);
    for (const s of MARK_STROKES) {
      expect(svg).toContain(`d="${s.d}"`);
      expect(svg).toContain(`stroke-width="${s.width}"`);
    }
    expect(svg).toContain(`rx="${TILE_RADIUS}"`);
    expect(svg).toContain(`fill="${BRAND_ORANGE}"`);
    expect(svg).toContain(`fill="${BRAND_INK}"`);
  });
});
