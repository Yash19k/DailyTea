import { enforceRateLimit, setReaction } from '@techpulse/core/group';
import { REACTION_EMOJIS } from '@techpulse/core/shared';
import { ValidationError } from '@techpulse/core/util';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { forStory, readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({
  emoji: z.enum(REACTION_EMOJIS),
  /** The state the device wants: on (default) or off. Repeats are harmless. */
  on: z.boolean().default(true),
});

/**
 * POST /api/story/[id]/react {emoji, on} → 200 {counts, mine} (SPEC §8.4, §11.2).
 * Needs the device id header; 120 reactions per device per day.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('react', async () => {
    const { id } = await ctx.params;
    return forStory(
      id,
      (to) => `/api/story/${to}/react`,
      async (storyId) => {
        const body = await readJson(req, Body);
        const who = requester(req);
        if (!who.deviceId) {
          throw new ValidationError(
            'Reactions need this device’s id: reload the page and try again.',
          );
        }
        await enforceRateLimit('react', who);
        const state = await setReaction({
          clusterId: storyId,
          deviceId: who.deviceId,
          nickname: who.nickname,
          emoji: body.emoji,
          on: body.on,
        });
        return Response.json(state, { headers: { 'Cache-Control': 'no-store' } });
      },
    );
  });
}
