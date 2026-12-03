import { enforceRateLimit } from '@techpulse/core/group';
import { answerQuizQuestion } from '@techpulse/core/quiz';
import { NotFoundError, ValidationError } from '@techpulse/core/util';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({
  index: z.number().int().min(0).max(50),
  choice: z.number().int().min(0).max(3),
});

/**
 * POST /api/quiz/[id]/attempt {index, choice} → 200 {correct, correctIndex, explanation,
 * supportingSentence, progress} (SPEC §8.4, §11.5). One attempt per device; answers go in
 * order and are locked once sent.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('quiz.attempt', async () => {
    const { id } = await ctx.params;
    const quizId = Number(id);
    if (!Number.isSafeInteger(quizId) || quizId <= 0) throw new NotFoundError('Quiz not found');
    const body = await readJson(req, Body);
    const who = requester(req);
    if (!who.deviceId) {
      throw new ValidationError('The quiz needs this device’s id: reload the page and try again.');
    }
    await enforceRateLimit('quiz', who);
    const result = await answerQuizQuestion({
      quizId,
      deviceId: who.deviceId,
      nickname: who.nickname,
      index: body.index,
      choice: body.choice,
    });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  });
}
