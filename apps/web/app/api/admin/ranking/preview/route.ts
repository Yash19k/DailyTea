import { rankingPreview } from '@techpulse/core/admin';
import { rankingWeightsSchema } from '@techpulse/core/settings';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({ weights: rankingWeightsSchema });

/** POST /api/admin/ranking/preview {weights} → the top 10 under those weights (nothing saved). */
export async function POST(req: Request) {
  return handle('admin.ranking.preview', async () => {
    requireAdmin(req);
    const { weights } = await readJson(req, Body);
    const preview = await rankingPreview(weights);
    return Response.json(preview, { headers: { 'Cache-Control': 'no-store' } });
  });
}
