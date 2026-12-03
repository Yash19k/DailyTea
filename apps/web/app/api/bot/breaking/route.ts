import { botBreakingStory, recordBotBreakingPost } from '@techpulse/core/admin';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireCaller } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const Body = z.object({ storyId: z.uuid() });

/**
 * GET /api/bot/breaking (BOT_TOKEN): `{story}`, the breaking alert the optional WhatsApp bot
 * may post now (`WA_BOT_BREAKING=true`, at most one a day), or `{story: null}`. Cached text
 * only: no LLM call.
 */
export async function GET(req: Request) {
  return handle('bot.breaking', async () => {
    requireCaller(req, ['bot', 'admin']);
    return Response.json({ story: await botBreakingStory() }, { headers: NO_STORE });
  });
}

/** POST /api/bot/breaking {storyId} (BOT_TOKEN): the bot posted it. Idempotent. */
export async function POST(req: Request) {
  return handle('bot.breaking.posted', async () => {
    requireCaller(req, ['bot', 'admin']);
    const { storyId } = await readJson(req, Body);
    return Response.json(await recordBotBreakingPost(storyId), { headers: NO_STORE });
  });
}
