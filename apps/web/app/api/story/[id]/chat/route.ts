import { answerChat, chatRequestSchema, loadChatContext } from '@techpulse/core/chat';
import { enforceRateLimit } from '@techpulse/core/group';
import { getLogger } from '@techpulse/core/util';
import { handle } from '@/lib/api';
import { forStory, readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

/**
 * POST /api/story/[id]/chat {messages} → NDJSON stream of {type: delta|done|error}
 * (SPEC §8.4, §11.4). One event per line, so a proxy that buffers the response still
 * delivers a working (if not live) answer. 20 messages per device per day; the
 * conversation is the client's and is never stored.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('chat', async () => {
    const { id } = await ctx.params;
    return forStory(
      id,
      (to) => `/api/story/${to}/chat`,
      async (storyId) => {
        const body = await readJson(req, chatRequestSchema);
        // 404 before the limit is spent or the stream starts.
        const chat = await loadChatContext(storyId);
        await enforceRateLimit('chat', requester(req));

        const encoder = new TextEncoder();
        const abort = new AbortController();
        req.signal.addEventListener('abort', () => abort.abort(), { once: true });
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (event: unknown) => {
              if (!abort.signal.aborted) {
                controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
              }
            };
            try {
              for await (const event of answerChat(chat, body.messages, { signal: abort.signal })) {
                send(event);
              }
            } catch (err) {
              getLogger('api.chat').error({ err }, 'chat stream failed');
              send({ type: 'error', message: 'Something went wrong. Try again.' });
            } finally {
              if (!abort.signal.aborted) controller.close();
            }
          },
          cancel() {
            abort.abort(); // the reader went away: stop the model too
          },
        });
        return new Response(stream, {
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Accel-Buffering': 'no',
          },
        });
      },
    );
  });
}
