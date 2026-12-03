import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { quizAttempts, quizzes, type Source } from '../db/schema';
import { resetLLMProviders, setLLMProvidersForTesting } from '../llm/client';
import { setMockResponder } from '../llm/mock';
import { resetDb } from '../test/db';
import { addSource, addStory } from '../test/fixtures';
import { ValidationError } from '../util/errors';
import { runQuiz } from './generate';
import { answerQuizQuestion, getQuiz, listQuizzes, quizLeaderboard, quizView } from './play';

const NOW = new Date('2026-12-06T04:30:00Z'); // Sunday 10:00 IST
const WEEK = '2026-11-30';
const DEV_A = '11111111-1111-4111-8111-111111111111';
const DEV_B = '22222222-2222-4222-8222-222222222222';

let source: Source;

const FACTS = [
  [
    'Gemini 4 ships',
    'Google',
    'Google released Gemini 4 on Tuesday with a much larger context window.',
  ],
  [
    'Nvidia unveils Rubin',
    'Nvidia',
    'Nvidia unveiled its Rubin data-centre chips at a Taipei event this week.',
  ],
  [
    'Anthropic publishes encryption paper',
    'Anthropic',
    'Anthropic published a paper on encrypted model weights for cloud users.',
  ],
  [
    'Soket AI raises funding',
    'Soket AI',
    'Soket AI raised 27 million dollars to build Indian language models.',
  ],
  [
    'OpenAI launches Dots',
    'OpenAI',
    'OpenAI launched Dots, a new assistant for Salesforce customers.',
  ],
] as const;

async function seedWeek() {
  const out = [];
  for (const [i, [title, entity, text]] of FACTS.entries()) {
    out.push(
      await addStory(source, title, {
        now: NOW,
        hoursOld: 24 + i,
        cluster: { peakHotScore: 10 - i, entities: [entity] },
        article: { contentStatus: 'ok', contentText: text },
      }),
    );
  }
  return out;
}

/** A model reply with one good question per story (correct option first). */
function goodReply() {
  return {
    questions: FACTS.map(([, entity, text], i) => ({
      story: i + 1,
      question: `Which company is behind story ${i + 1}?`,
      options: [entity, 'Apple', 'Meta', 'IBM'].map((t, j) => ({ text: t, correct: j === 0 })),
      explanation: `${entity} did it.`,
      supporting_sentence: text,
    })),
  };
}

beforeEach(async () => {
  await resetDb();
  source = await addSource({ slug: 'wire' });
});
afterEach(() => {
  setMockResponder('quiz', null);
  resetLLMProviders();
});
afterAll(closeDb);

describe('runQuiz', () => {
  it("builds the week's quiz from checked model questions, once", async () => {
    await seedWeek();
    setMockResponder('quiz', () => goodReply());
    const result = await runQuiz({ now: NOW });
    expect(result).toMatchObject({
      weekStart: WEEK,
      candidates: 5,
      questions: 5,
      fromModel: 5,
      model: 'mock-smart',
    });

    const quiz = await getQuiz();
    expect(quiz?.weekStart).toBe(WEEK);
    for (const q of quiz!.questions) {
      expect(q.options).toHaveLength(4);
      expect(q.options[q.correctIndex]).not.toMatch(/^(Apple|Meta|IBM)$/);
    }
    // A second run the same week keeps it.
    await expect(runQuiz({ now: NOW })).resolves.toMatchObject({ skipped: 'already generated' });
  });

  it('falls back to headline fill-in-the-blanks without a model', async () => {
    await seedWeek();
    setLLMProvidersForTesting({ llm: null });
    const result = await runQuiz({ now: NOW });
    // "Gemini 4 ships" doesn't name its entity (Google) in the headline: no blank to fill.
    expect(result).toMatchObject({ fromModel: 0, fallback: 4, questions: 4, model: null });
    expect(result.llmError).toMatch(/No LLM provider/);
    const quiz = await getQuiz(WEEK);
    expect(quiz!.questions[0]!.question).toMatch(/^Fill in the blank/);
  });

  it('skips a week without enough stories', async () => {
    await addStory(source, 'Lonely story', { now: NOW });
    await expect(runQuiz({ now: NOW })).resolves.toMatchObject({
      skipped: 'not enough stories this week',
    });
  });
});

describe('playing', () => {
  it('checks answers one at a time, locks them, and ranks finished players', async () => {
    await seedWeek();
    setMockResponder('quiz', () => goodReply());
    await runQuiz({ now: NOW });
    const quiz = (await getQuiz())!;
    const total = quiz.questions.length;

    // Before answering, the page gets no answer key.
    const fresh = await quizView(quiz, DEV_A);
    expect(fresh).toMatchObject({ isCurrent: true, progress: null });
    expect(fresh.reveals.every((r) => r === null)).toBe(true);
    expect(JSON.stringify(fresh.questions)).not.toContain('correctIndex');

    // Device A answers everything right; B gets the first one wrong and stops halfway.
    for (let i = 0; i < total; i++) {
      const res = await answerQuizQuestion({
        quizId: quiz.id,
        deviceId: DEV_A,
        nickname: 'Asha',
        index: i,
        choice: quiz.questions[i]!.correctIndex,
      });
      expect(res.correct).toBe(true);
    }
    const wrong = (quiz.questions[0]!.correctIndex + 1) % 4;
    const first = await answerQuizQuestion({
      quizId: quiz.id,
      deviceId: DEV_B,
      nickname: 'Ravi',
      index: 0,
      choice: wrong,
    });
    expect(first).toMatchObject({ correct: false, correctIndex: quiz.questions[0]!.correctIndex });
    expect(first.supportingSentence).toBe(FACTS[0][2]);

    // Locked: no skipping ahead, no changing an answer, no second attempt.
    await expect(
      answerQuizQuestion({
        quizId: quiz.id,
        deviceId: DEV_B,
        nickname: 'Ravi',
        index: 2,
        choice: 0,
      }),
    ).rejects.toThrow('Answer question 2 next.');
    await expect(
      answerQuizQuestion({
        quizId: quiz.id,
        deviceId: DEV_B,
        nickname: 'Ravi',
        index: 0,
        choice: 0,
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      answerQuizQuestion({
        quizId: quiz.id,
        deviceId: DEV_A,
        nickname: 'Asha',
        index: 0,
        choice: 0,
      }),
    ).rejects.toThrow('You already finished this quiz.');

    const viewB = await quizView(quiz, DEV_B);
    expect(viewB.progress).toEqual({ answers: [wrong], score: 0, completed: false });
    expect(viewB.reveals.filter(Boolean)).toHaveLength(1);

    // Only finished attempts are on the leaderboard.
    expect(await quizLeaderboard(quiz.id)).toEqual([
      expect.objectContaining({ rank: 1, nickname: 'Asha', score: total, total }),
    ]);
    expect(await listQuizzes()).toEqual([
      { id: quiz.id, weekStart: WEEK, questions: total, players: 1 },
    ]);
  });

  it('turns older quizzes into practice mode', async () => {
    await getDb()
      .insert(quizzes)
      .values({
        weekStart: '2026-11-23',
        questions: [
          {
            question: 'Old?',
            options: ['a', 'b', 'c', 'd'],
            correctIndex: 2,
            explanation: 'c',
            clusterId: 'x',
            supportingSentence: 'c is right here.',
          },
        ],
      });
    await getDb().insert(quizzes).values({ weekStart: WEEK, questions: [] });
    const old = (await getQuiz('2026-11-23'))!;
    const view = await quizView(old, DEV_A);
    expect(view.isCurrent).toBe(false);
    expect(view.reveals[0]).toMatchObject({ correctIndex: 2 });
    await expect(
      answerQuizQuestion({ quizId: old.id, deviceId: DEV_A, nickname: null, index: 0, choice: 2 }),
    ).rejects.toThrow(/practice mode/);
    expect(await getDb().select().from(quizAttempts)).toHaveLength(0);
    await expect(getQuiz('not-a-week')).rejects.toBeInstanceOf(ValidationError);
  });
});
