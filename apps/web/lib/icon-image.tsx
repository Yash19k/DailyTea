import { ImageResponse } from 'next/og';
import { BRAND_INK, BRAND_ORANGE, BrandMark } from './brand';

/**
 * The mark of app/icon.svg as a PNG of any size (app icons, push notifications, Apple
 * touch icon). Maskable icons fill the square with orange and keep the cup inside the
 * 80 % safe zone; the OS crops them to its own shape.
 */
export function iconImage(size: number, maskable: boolean): ImageResponse {
  return new ImageResponse(
    maskable ? (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          background: BRAND_ORANGE,
        }}
      >
        <BrandMark size={Math.round(size * 0.72)} tile={null} ink={BRAND_INK} />
      </div>
    ) : (
      <div style={{ display: 'flex', width: '100%', height: '100%' }}>
        <BrandMark size={size} />
      </div>
    ),
    {
      width: size,
      height: size,
      headers: { 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' },
    },
  );
}
