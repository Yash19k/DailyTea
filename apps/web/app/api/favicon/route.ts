import { getFavicon, normalizeFaviconDomain } from '@techpulse/core/feed';
import type { NextRequest } from 'next/server';
import { errorResponse, handle } from '@/lib/api';

export const dynamic = 'force-dynamic';

const WEEK = 7 * 24 * 3600;
const DAY = 24 * 3600;

/** GET /api/favicon?d=<hostname> → the outlet's icon, or a generated letter tile. */
export async function GET(req: NextRequest) {
  return handle('favicon', async () => {
    const domain = normalizeFaviconDomain(req.nextUrl.searchParams.get('d'));
    if (!domain) return errorResponse(400, 'bad_request', 'Expected ?d=<hostname>');
    const icon = await getFavicon(domain);
    if (icon.kind === 'image') {
      return new Response(new Blob([icon.bytes as Uint8Array<ArrayBuffer>]), {
        headers: {
          'Content-Type': icon.contentType,
          'Cache-Control': `public, max-age=${WEEK}, stale-while-revalidate=${WEEK}`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return new Response(icon.svg, {
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        // Shorter: the outlet may become known (and its real icon available) later.
        'Cache-Control': `public, max-age=${DAY}`,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}
