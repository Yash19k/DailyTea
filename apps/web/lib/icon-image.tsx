import { ImageResponse } from 'next/og';

/**
 * The pulse mark of app/icon.svg as a PNG of any size (app icons, push notifications,
 * Apple touch icon). Maskable icons keep the mark inside the 80 % safe zone.
 */
export function iconImage(size: number, maskable: boolean): ImageResponse {
  const mark = Math.round(size * (maskable ? 0.6 : 0.8));
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0a0a0b',
          borderRadius: maskable ? 0 : Math.round(size * 0.22),
        }}
      >
        <svg width={mark} height={mark} viewBox="0 0 32 32">
          <path
            d="M5 17h5l3-8 6 15 3-7h5"
            fill="none"
            stroke="#ff7a1a"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    ),
    {
      width: size,
      height: size,
      headers: { 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' },
    },
  );
}
