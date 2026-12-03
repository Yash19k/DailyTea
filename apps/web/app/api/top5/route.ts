import { getTop5 } from '@techpulse/core/feed';
import { handle, SHORT_CACHE } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** GET /api/top5 → today's Top 5 (the share picker's snapshot, or the hottest stories). */
export async function GET() {
  return handle('top5', async () =>
    Response.json(await getTop5(), { headers: { 'Cache-Control': SHORT_CACHE } }),
  );
}
