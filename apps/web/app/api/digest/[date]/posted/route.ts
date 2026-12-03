import { markDigestPosted } from '@techpulse/core/digest';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireCaller } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({ via: z.enum(['bot', 'manual']).optional() });

/**
 * POST /api/digest/[date]/posted {via?} → 200 {digest, alreadyPosted} (BOT_TOKEN or
 * ADMIN_TOKEN). Idempotent: a digest already posted stays as it was.
 */
export async function POST(req: Request, ctx: { params: Promise<{ date: string }> }) {
  return handle('digest.posted', async () => {
    const who = requireCaller(req);
    const { date } = await ctx.params;
    const body = await readJson(req, Body);
    const result = await markDigestPosted(date, body.via ?? (who === 'bot' ? 'bot' : 'manual'));
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  });
}
