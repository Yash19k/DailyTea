import { enforceRateLimit } from '@techpulse/core/group';
import { SUMMARY_MODES } from '@techpulse/core/shared';
import { getSummary } from '@techpulse/core/summaries';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { forStory, readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({ mode: z.enum(SUMMARY_MODES) });

/**
 * POST /api/story/[id]/summary {mode} → SummaryView (SPEC §8.4). Cached summaries are
 * free; generating one counts against the caller's daily limit (429 with Retry-After).
 * Without a working LLM the answer is the extractive "Quick excerpt".
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('summary', async () => {
    const { id } = await ctx.params;
    return forStory(
      id,
      (to) => `/api/story/${to}/summary`,
      async (storyId) => {
        const { mode } = await readJson(req, Body);
        const who = requester(req);
        const view = await getSummary(storyId, mode, {
          beforeGenerate: () => enforceRateLimit('summary', who),
        });
        return Response.json(view, { headers: { 'Cache-Control': 'no-store' } });
      },
    );
  });
}
