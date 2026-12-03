import { getStory, isStoryId } from '@techpulse/core/feed';
import { NotFoundError } from '@techpulse/core/util';
import { handle, SHORT_CACHE } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** GET /api/story/[id] → StoryDetail; a merged story redirects to the one it joined. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('story', async () => {
    const { id } = await ctx.params;
    if (!isStoryId(id)) throw new NotFoundError('Story not found');
    const found = await getStory(id);
    if (found.kind === 'merged') {
      return new Response(null, { status: 308, headers: { Location: `/api/story/${found.id}` } });
    }
    if (found.kind === 'missing') throw new NotFoundError('Story not found');
    return Response.json(found.story, { headers: { 'Cache-Control': SHORT_CACHE } });
  });
}
