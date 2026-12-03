import { enforceRateLimit, recordShare } from '@techpulse/core/group';
import { NICKNAME_MAX } from '@techpulse/core/shared';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { forStory, readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({
  channel: z.enum(['whatsapp', 'copy']).default('whatsapp'),
  // Normalized (and cut to NICKNAME_MAX characters) by recordShare.
  nickname: z
    .string()
    .max(NICKNAME_MAX * 8)
    .nullish(),
});

/**
 * POST /api/story/[id]/shared {channel, nickname?} → 201 {lastShared}: "Posted it to the
 * group?" → Yes (SPEC §10.1). The story then shows "Shared by …" and stays out of the Top 5
 * for a week.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('shared', async () => {
    const { id } = await ctx.params;
    return forStory(
      id,
      (to) => `/api/story/${to}/shared`,
      async (storyId) => {
        const body = await readJson(req, Body);
        const who = requester(req);
        await enforceRateLimit('shared', who);
        const lastShared = await recordShare({
          clusterId: storyId,
          deviceId: who.deviceId,
          nickname: body.nickname ?? who.nickname,
          channel: body.channel,
        });
        return Response.json(
          { lastShared },
          { status: 201, headers: { 'Cache-Control': 'no-store' } },
        );
      },
    );
  });
}
