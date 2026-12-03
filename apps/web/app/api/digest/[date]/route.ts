import { getDigest } from '@techpulse/core/digest';
import { ValidationError } from '@techpulse/core/util';
import { handle, SHORT_CACHE } from '@/lib/api';
import { caller } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/digest/[date]?format=json|whatsapp (SPEC §8.4). `[date]` is `YYYY-MM-DD` or
 * `today` (IST). Before today's digest is built, anyone gets a preview from the current
 * Top 5; the bot and admins (Bearer token) get it stored, so what they post is what we keep.
 * `X-Digest-Posted-At` tells the bot it was already posted.
 */
export async function GET(req: Request, ctx: { params: Promise<{ date: string }> }) {
  return handle('digest', async () => {
    const { date } = await ctx.params;
    const format = new URL(req.url).searchParams.get('format') ?? 'json';
    if (format !== 'json' && format !== 'whatsapp') {
      throw new ValidationError('format must be json or whatsapp.');
    }
    const who = caller(req);
    const digest = await getDigest(date, { materialize: who !== null });
    const headers: Record<string, string> = {
      'Cache-Control': who ? 'private, no-store' : SHORT_CACHE,
      'X-Digest-Status': digest.status,
      'X-Digest-Date': digest.date,
      ...(digest.postedAt ? { 'X-Digest-Posted-At': digest.postedAt } : {}),
    };
    if (format === 'whatsapp') {
      return new Response(digest.whatsappText, {
        headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return Response.json({ digest }, { headers });
  });
}
