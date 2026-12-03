import { saveRankingWeights } from '@techpulse/core/admin';
import { rankingWeightsSchema } from '@techpulse/core/settings';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { triggerAction } from '@/lib/admin-jobs';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({ weights: rankingWeightsSchema });

/**
 * PUT /api/admin/ranking {weights} → 200 {weights, rerank}: saves the weights
 * (settings.ranking_weights) and starts a rank run so the feed follows at once.
 */
export async function PUT(req: Request) {
  return handle('admin.ranking.save', async () => {
    requireAdmin(req);
    const { weights } = await readJson(req, Body);
    const saved = await saveRankingWeights(weights);
    const rerank = await triggerAction('rank').catch(() => null);
    return Response.json({ weights: saved, rerank }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
