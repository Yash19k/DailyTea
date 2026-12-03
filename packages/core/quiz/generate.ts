import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { quizAttempts, quizzes, type QuizQuestion } from '../db/schema';
import { generateJson } from '../llm/client';
import {
  QUIZ_SYSTEM,
  quizPrompt,
  quizReplySchema,
  type QuizReply,
  type QuizStoryInput,
} from '../llm/prompts/quiz';
import { plainText } from '../shared/format';
import { startOfZonedDay, weekStartOf } from '../shared/time';
import { errorSummary, LLMUnavailableError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * The weekly quiz (SPEC §11.5), Sunday 10:00 IST: 10 questions from the week's top 20
 * stories (peak hot score, plus shares). Every model question is checked: four distinct
 * options, exactly one marked correct, and a supporting sentence that really is in the
 * story's text. Gaps are filled with fill-in-the-blank headline questions, which are also
 * the whole quiz when no model is available.
 */

export const QUIZ_SIZE = 10;
export const QUIZ_CANDIDATES = 20;
export const QUIZ_MIN_QUESTIONS = 4;
const STORY_TEXT_CHARS = 1_500;
const MAX_PER_STORY = 2;

export interface QuizCandidate extends QuizStoryInput {
  clusterId: string;
  entities: string[];
}

type CandidateRow = {
  id: string;
  title: string;
  entities: string[] | null;
  outlet: string | null;
  text: string | null;
  excerpt: string | null;
};

export async function quizCandidates(weekStart: string, now: Date): Promise<QuizCandidate[]> {
  const since = startOfZonedDay(weekStart);
  const { rows } = await getDb().execute<CandidateRow>(sql`
    select c.id::text as id, c.title, c.entities, best.outlet, best.text, best.excerpt
    from clusters c
    left join lateral (
      select coalesce(a.outlet, s.name) as outlet,
             case when a.content_status = 'ok' then left(a.content_text, ${STORY_TEXT_CHARS}) end as text,
             a.excerpt
      from articles a join sources s on s.id = a.source_id
      where a.cluster_id = c.id
      order by (a.content_status = 'ok' and a.content_text is not null) desc,
               (a.id = c.representative_article_id) desc, s.weight desc, a.id
      limit 1
    ) best on true
    where c.first_seen_at >= ${since} and c.first_seen_at <= ${now}
      and c.is_tech_relevant and not c.is_promotional
    order by c.peak_hot_score
             + 0.5 * ln(1 + (select count(*) from shares sh where sh.cluster_id = c.id)) desc,
             c.id
    limit ${QUIZ_CANDIDATES}`);
  return rows.map((r) => ({
    clusterId: r.id,
    title: r.title,
    entities: r.entities ?? [],
    outlet: r.outlet,
    text: (r.text?.replace(/\s+/g, ' ') || plainText(r.excerpt)).trim(),
  }));
}

// ── checks ───────────────────────────────────────────────────────────────────

const words = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

const trigrams = (t: readonly string[]) =>
  new Set(t.slice(0, Math.max(0, t.length - 2)).map((_, i) => `${t[i]} ${t[i + 1]} ${t[i + 2]}`));

/** The sentence is in the source: word for word, or with at most small edits (≥ 85 % of trigrams). */
export function isSupported(sentence: string, source: string): boolean {
  const w = words(sentence);
  if (w.length < 5) return false;
  const src = words(source);
  if (` ${src.join(' ')} `.includes(` ${w.join(' ')} `)) return true;
  const have = trigrams(src);
  const need = [...trigrams(w)];
  return need.length > 0 && need.filter((g) => have.has(g)).length / need.length >= 0.85;
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'in',
  'on',
  'for',
  'and',
  'or',
  'by',
  'with',
  'its',
  'it',
  'is',
  'was',
  'at',
  'as',
]);

/** At least one meaningful word (or number) of the answer is in the supporting sentence. */
export function answerInSentence(answer: string, sentence: string): boolean {
  const have = new Set(words(sentence));
  return words(answer).some((w) => !STOP.has(w) && (w.length >= 3 || /\d/.test(w)) && have.has(w));
}

/** Deterministic shuffle (mulberry32 seeded from a string), so a rerun gives the same quiz. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let state = h >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function toQuestion(
  q: {
    question: string;
    options: Array<{ text: string; correct: boolean }>;
    explanation: string;
    supportingSentence: string;
  },
  story: QuizCandidate,
  seed: string,
): QuizQuestion {
  const shuffled = seededShuffle(q.options, seed);
  return {
    question: q.question.trim(),
    options: shuffled.map((o) => o.text.trim()) as [string, string, string, string],
    correctIndex: shuffled.findIndex((o) => o.correct),
    explanation: q.explanation.trim(),
    clusterId: story.clusterId,
    supportingSentence: q.supportingSentence.trim(),
    ...(story.outlet ? { outlet: story.outlet } : {}),
  };
}

export interface CheckedQuestions {
  questions: QuizQuestion[];
  dropped: Array<{ question: string; reason: string }>;
}

/** Keeps the model's questions that pass every check, one per story first. */
export function checkQuizReply(
  reply: QuizReply,
  stories: readonly QuizCandidate[],
  weekStart: string,
): CheckedQuestions {
  const dropped: CheckedQuestions['dropped'] = [];
  const valid: Array<{ q: QuizQuestion; story: number }> = [];
  const seen = new Set<string>();
  reply.questions.forEach((raw, i) => {
    const drop = (reason: string) => dropped.push({ question: raw.question, reason });
    const story = stories[raw.story - 1];
    if (!story) return drop('unknown story');
    const correct = raw.options.filter((o) => o.correct);
    if (correct.length !== 1) return drop(`${correct.length} options marked correct`);
    if (new Set(raw.options.map((o) => words(o.text).join(' '))).size !== 4)
      return drop('duplicate options');
    const source = `${story.title}\n${story.text}`;
    if (!isSupported(raw.supporting_sentence, source))
      return drop('supporting sentence not in the story');
    if (!answerInSentence(correct[0]!.text, raw.supporting_sentence)) {
      return drop('the answer is not in its supporting sentence');
    }
    const key = words(raw.question).join(' ');
    if (seen.has(key)) return drop('duplicate question');
    seen.add(key);
    valid.push({
      story: raw.story,
      q: toQuestion(
        { ...raw, supportingSentence: raw.supporting_sentence },
        story,
        `${weekStart}:${i}`,
      ),
    });
  });

  // One question per story first, then a second one where needed.
  const perStory = new Map<number, number>();
  const picked: QuizQuestion[] = [];
  for (let round = 1; round <= MAX_PER_STORY && picked.length < QUIZ_SIZE; round++) {
    for (const v of valid) {
      if (picked.length >= QUIZ_SIZE) break;
      const n = perStory.get(v.story) ?? 0;
      if (n !== round - 1 || picked.includes(v.q)) continue;
      perStory.set(v.story, n + 1);
      picked.push(v.q);
    }
  }
  return { questions: picked, dropped };
}

// ── fallback: fill-in-the-blank headlines ────────────────────────────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * "Fill in the blank from this week's headline": the blank is an entity of the story, the
 * wrong options are entities from other top stories. No LLM needed.
 */
export function clozeQuestions(
  stories: readonly QuizCandidate[],
  weekStart: string,
  max: number,
  skip: ReadonlySet<string> = new Set(),
): QuizQuestion[] {
  const pool = new Map<string, string>();
  for (const s of stories) {
    for (const e of s.entities) {
      const name = e.trim();
      if (name.length >= 2 && name.length <= 40) pool.set(name.toLowerCase(), name);
    }
  }
  const out: QuizQuestion[] = [];
  for (const [i, s] of stories.entries()) {
    if (out.length >= max) break;
    if (skip.has(s.clusterId)) continue;
    const answer = [...s.entities]
      .map((e) => e.trim())
      .sort((a, b) => b.length - a.length)
      .find(
        (e) =>
          e.length >= 2 &&
          new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(e)}($|[^\\p{L}\\p{N}])`, 'iu').test(s.title),
      );
    if (!answer) continue;
    const title = s.title.toLowerCase();
    const distractors = seededShuffle(
      [...pool.entries()].filter(([key]) => key !== answer.toLowerCase() && !title.includes(key)),
      `${weekStart}:cloze:${i}`,
    )
      .slice(0, 3)
      .map(([, name]) => name);
    if (distractors.length < 3) continue;
    const blanked = s.title.replace(new RegExp(escapeRe(answer), 'iu'), '_____');
    out.push(
      toQuestion(
        {
          question: `Fill in the blank from this week's headline: “${blanked}”`,
          options: [
            { text: answer, correct: true },
            ...distractors.map((text) => ({ text, correct: false })),
          ],
          explanation: `The headline: “${s.title}”`,
          supportingSentence: s.title,
        },
        s,
        `${weekStart}:cloze-options:${i}`,
      ),
    );
  }
  return out;
}

// ── the job ──────────────────────────────────────────────────────────────────

export async function saveQuiz(
  weekStart: string,
  questions: QuizQuestion[],
  model: string | null,
): Promise<{ id: number; replaced: boolean }> {
  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: quizzes.id })
      .from(quizzes)
      .where(eq(quizzes.weekStart, weekStart));
    const [row] = await tx
      .insert(quizzes)
      .values({ weekStart, questions, model })
      .onConflictDoUpdate({
        target: quizzes.weekStart,
        set: { questions, model, createdAt: new Date() },
      })
      .returning({ id: quizzes.id });
    // Answers to replaced questions mean nothing: the leaderboard starts over.
    if (existing) await tx.delete(quizAttempts).where(eq(quizAttempts.quizId, row!.id));
    return { id: row!.id, replaced: Boolean(existing) };
  });
}

export interface QuizRunResult {
  weekStart: string;
  candidates: number;
  questions: number;
  fromModel: number;
  fallback: number;
  dropped: number;
  model: string | null;
  replaced?: boolean;
  llmError?: string;
  skipped?: string;
}

/** Generates (or with `force`, regenerates) this week's quiz. */
export async function runQuiz(opts: { now?: Date; force?: boolean } = {}): Promise<QuizRunResult> {
  const now = opts.now ?? new Date();
  const weekStart = weekStartOf(now);
  const log = getLogger('quiz');
  const base = {
    weekStart,
    candidates: 0,
    questions: 0,
    fromModel: 0,
    fallback: 0,
    dropped: 0,
    model: null,
  };

  const [existing] = await getDb()
    .select({ id: quizzes.id, questions: quizzes.questions })
    .from(quizzes)
    .where(eq(quizzes.weekStart, weekStart));
  if (existing && !opts.force) {
    return { ...base, questions: existing.questions.length, skipped: 'already generated' };
  }

  const stories = await quizCandidates(weekStart, now);
  if (stories.length < QUIZ_MIN_QUESTIONS) {
    return { ...base, candidates: stories.length, skipped: 'not enough stories this week' };
  }

  let checked: CheckedQuestions = { questions: [], dropped: [] };
  let model: string | null = null;
  let llmError: string | undefined;
  for (const tier of ['smart', 'fast'] as const) {
    try {
      const res = await generateJson({
        feature: 'quiz',
        tier,
        system: QUIZ_SYSTEM,
        prompt: quizPrompt(stories),
        schema: quizReplySchema,
        maxOutputTokens: 8_192,
        now,
      });
      checked = checkQuizReply(res.data, stories, weekStart);
      model = res.model;
      llmError = undefined;
      break;
    } catch (err) {
      if (!(err instanceof LLMUnavailableError)) throw err;
      llmError = errorSummary(err, 300);
      log.warn({ tier, reason: err.reason }, 'quiz model unavailable');
    }
  }
  if (checked.dropped.length > 0) log.info({ dropped: checked.dropped }, 'quiz questions dropped');

  const used = new Set(checked.questions.map((q) => q.clusterId));
  const fill = clozeQuestions(stories, weekStart, QUIZ_SIZE - checked.questions.length, used);
  const questions = [...checked.questions, ...fill];
  const result = {
    ...base,
    candidates: stories.length,
    questions: questions.length,
    fromModel: checked.questions.length,
    fallback: fill.length,
    dropped: checked.dropped.length,
    model,
    ...(llmError ? { llmError } : {}),
  };
  if (questions.length < QUIZ_MIN_QUESTIONS)
    return { ...result, skipped: 'too few questions passed the checks' };
  const saved = await saveQuiz(weekStart, questions, model);
  return { ...result, replaced: saved.replaced };
}
