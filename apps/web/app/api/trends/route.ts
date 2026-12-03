import { getTrends } from '@techpulse/core/trends';
import { handle, SHORT_CACHE } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** GET /api/trends → {trends} (SPEC §8.4, §11.3): the latest top 10 rising entities. */
export async function GET() {
  return handle('trends', async () => {
    const trends = await getTrends(10);
    return Response.json({ trends }, { headers: { 'Cache-Control': SHORT_CACHE } });
  });
}
