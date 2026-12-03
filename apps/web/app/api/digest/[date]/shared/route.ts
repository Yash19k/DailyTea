import { recordDigestShare } from '@techpulse/core/digest';
import { enforceRateLimit } from '@techpulse/core/group';
import { NICKNAME_MAX, normalizeNickname } from '@techpulse/core/shared';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({
  channel: z.enum(['whatsapp', 'copy']).default('whatsapp'),
  nickname: z
    .string()
    .max(NICKNAME_MAX * 8)
    .nullish(),
});

/**
 * POST /api/digest/[date]/shared {channel, nickname?} → 201 {lastShared, alreadyPosted}:
 * "Posted it to the group?" → Yes on the digest page. Every story in it counts as shared,
 * and the digest as posted, so the optional bot won't post it again.
 */
export async function POST(req: Request, ctx: { params: Promise<{ date: string }> }) {
  return handle('digest.shared', async () => {
    const { date } = await ctx.params;
    const body = await readJson(req, Body);
    const who = requester(req);
    await enforceRateLimit('shared', who);
    const result = await recordDigestShare({
      date,
      deviceId: who.deviceId,
      nickname: body.nickname ?? who.nickname,
    });
    // Someone else had posted it already: don't claim it for this nickname.
    const nickname = result.alreadyPosted ? null : normalizeNickname(body.nickname ?? who.nickname);
    return Response.json(
      {
        lastShared: { nickname, at: result.digest.postedAt },
        alreadyPosted: result.alreadyPosted,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  });
}
