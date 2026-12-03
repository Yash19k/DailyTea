import { feedRequest, getFeed } from '@techpulse/core/feed';
import type { NextRequest } from 'next/server';
import { handle, SHORT_CACHE } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** GET /api/feed?category&window&sort&cursor&q&entity&limit → FeedPage */
export async function GET(req: NextRequest) {
  return handle('feed', async () => {
    const { filters, cursor, limit } = feedRequest(Object.fromEntries(req.nextUrl.searchParams));
    const page = await getFeed(filters, { cursor, limit });
    return Response.json(page, { headers: { 'Cache-Control': SHORT_CACHE } });
  });
}
