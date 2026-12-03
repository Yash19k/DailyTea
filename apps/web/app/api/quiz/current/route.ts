import { getQuiz, quizLeaderboard, quizView } from '@techpulse/core/quiz';
import { handle } from '@/lib/api';
import { requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

/**
 * GET /api/quiz/current → {quiz, leaderboard} (SPEC §8.4): the latest quiz without the
 * answer key (except for questions this device already answered), and its leaderboard.
 */
export async function GET(req: Request) {
  return handle('quiz.current', async () => {
    const quiz = await getQuiz();
    if (!quiz) {
      return Response.json(
        { quiz: null, leaderboard: [] },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const [view, leaderboard] = await Promise.all([
      quizView(quiz, requester(req).deviceId),
      quizLeaderboard(quiz.id),
    ]);
    return Response.json(
      { quiz: view, leaderboard },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  });
}
