import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { quizAttempts, quizzes, type Quiz, type QuizQuestion } from '../db/schema';
import { normalizeNickname } from '../shared/identity';
import type {
  LeaderboardEntry,
  QuizAnswerResult,
  QuizListItem,
  QuizProgress,
  QuizReveal,
  QuizView,
} from '../shared/quiz';
import { isDateString } from '../shared/time';
import { NotFoundError, ValidationError } from '../util/errors';

/**
 * Playing the quiz (SPEC §11.5). The latest quiz counts: one attempt per device, answers
 * checked by the server one at a time and locked, so the answer key never reaches the
 * page before a question is answered. Older quizzes are practice mode: the page gets the
 * answer key and nothing is recorded.
 */

const reveal = (q: QuizQuestion): QuizReveal => ({
  correctIndex: q.correctIndex,
  explanation: q.explanation,
  supportingSentence: q.supportingSentence,
  outlet: q.outlet ?? null,
  clusterId: q.clusterId,
});

async function latestQuizId(): Promise<number | null> {
  const [row] = await getDb()
    .select({ id: quizzes.id })
    .from(quizzes)
    .orderBy(desc(quizzes.weekStart))
    .limit(1);
  return row?.id ?? null;
}

async function progressOf(quiz: Quiz, deviceId: string | null): Promise<QuizProgress | null> {
  if (!deviceId) return null;
  const [attempt] = await getDb()
    .select()
    .from(quizAttempts)
    .where(and(eq(quizAttempts.quizId, quiz.id), eq(quizAttempts.deviceId, deviceId)));
  if (!attempt) return null;
  return {
    answers: attempt.answers,
    score: attempt.score,
    completed: attempt.answers.length >= quiz.questions.length,
  };
}

export async function quizView(quiz: Quiz, deviceId: string | null): Promise<QuizView> {
  const isCurrent = (await latestQuizId()) === quiz.id;
  const progress = isCurrent ? await progressOf(quiz, deviceId) : null;
  const answered = progress?.answers.length ?? 0;
  return {
    id: quiz.id,
    weekStart: quiz.weekStart,
    isCurrent,
    questions: quiz.questions.map((q) => ({
      question: q.question,
      options: q.options,
      clusterId: q.clusterId,
    })),
    progress,
    reveals: quiz.questions.map((q, i) => (!isCurrent || i < answered ? reveal(q) : null)),
  };
}

/** `week` is a Monday (`YYYY-MM-DD`); without one, the latest quiz. Null when none. */
export async function getQuiz(week?: string): Promise<Quiz | null> {
  if (week !== undefined && !isDateString(week))
    throw new ValidationError('Use a week like 2026-11-30.');
  const db = getDb();
  const [row] = week
    ? await db.select().from(quizzes).where(eq(quizzes.weekStart, week))
    : await db.select().from(quizzes).orderBy(desc(quizzes.weekStart)).limit(1);
  return row ?? null;
}

/**
 * Records one answer of the current quiz. Answers go in order and can't be changed: the
 * `index` must be the next unanswered question.
 */
export async function answerQuizQuestion(input: {
  quizId: number;
  deviceId: string;
  nickname: string | null;
  index: number;
  choice: number;
  now?: Date;
}): Promise<QuizAnswerResult> {
  const db = getDb();
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.id, input.quizId));
  if (!quiz) throw new NotFoundError('Quiz not found');
  if ((await latestQuizId()) !== quiz.id) {
    throw new ValidationError('This quiz is closed: play it in practice mode.');
  }
  const question = quiz.questions[input.index];
  if (!question) throw new ValidationError('No such question.');
  if (
    !Number.isInteger(input.choice) ||
    input.choice < 0 ||
    input.choice >= question.options.length
  ) {
    throw new ValidationError('Pick one of the four options.');
  }

  return db.transaction(async (tx) => {
    await tx
      .insert(quizAttempts)
      .values({
        quizId: quiz.id,
        deviceId: input.deviceId,
        nickname: normalizeNickname(input.nickname),
        score: 0,
        answers: [],
        createdAt: input.now ?? new Date(),
      })
      .onConflictDoNothing();
    const [attempt] = await tx
      .select()
      .from(quizAttempts)
      .where(and(eq(quizAttempts.quizId, quiz.id), eq(quizAttempts.deviceId, input.deviceId)))
      .for('update');
    if (!attempt) throw new Error('quiz attempt vanished');
    if (input.index !== attempt.answers.length) {
      throw new ValidationError(
        attempt.answers.length >= quiz.questions.length
          ? 'You already finished this quiz.'
          : `Answer question ${attempt.answers.length + 1} next.`,
      );
    }
    const correct = input.choice === question.correctIndex;
    const answers = [...attempt.answers, input.choice];
    const score = attempt.score + (correct ? 1 : 0);
    const nickname = normalizeNickname(input.nickname) ?? attempt.nickname;
    await tx
      .update(quizAttempts)
      .set({ answers, score, nickname })
      .where(eq(quizAttempts.id, attempt.id));
    return {
      index: input.index,
      choice: input.choice,
      correct,
      ...reveal(question),
      progress: { answers, score, completed: answers.length >= quiz.questions.length },
    };
  });
}

/** Finished attempts of a quiz, best first (earlier starters win ties). */
export async function quizLeaderboard(quizId: number, limit = 20): Promise<LeaderboardEntry[]> {
  const { rows } = await getDb().execute<{
    nickname: string | null;
    score: number;
    total: number;
    at: Date | string;
  }>(sql`
    select a.nickname, a.score::int as score, jsonb_array_length(q.questions)::int as total,
           a.created_at as at
    from quiz_attempts a join quizzes q on q.id = a.quiz_id
    where a.quiz_id = ${quizId}
      and jsonb_array_length(a.answers) >= jsonb_array_length(q.questions)
    order by a.score desc, a.created_at asc, a.id asc
    limit ${limit}`);
  let rank = 0;
  let prev: number | null = null;
  return rows.map((r, i) => {
    if (r.score !== prev) rank = i + 1;
    prev = r.score;
    return {
      rank,
      nickname: r.nickname,
      score: r.score,
      total: r.total,
      at: (r.at instanceof Date ? r.at : new Date(r.at)).toISOString(),
    };
  });
}

export async function listQuizzes(limit = 20): Promise<QuizListItem[]> {
  const { rows } = await getDb().execute<{
    id: number;
    week_start: string;
    questions: number;
    players: number;
  }>(sql`
    select q.id::int as id, q.week_start::text as week_start,
           jsonb_array_length(q.questions)::int as questions,
           (select count(*)::int from quiz_attempts a where a.quiz_id = q.id
              and jsonb_array_length(a.answers) >= jsonb_array_length(q.questions)) as players
    from quizzes q order by q.week_start desc limit ${limit}`);
  return rows.map((r) => ({
    id: r.id,
    weekStart: r.week_start,
    questions: r.questions,
    players: r.players,
  }));
}
