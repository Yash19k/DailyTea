'use client';

import {
  quizScoreText,
  type LeaderboardEntry,
  type QuizAnswerResult,
  type QuizReveal,
  type QuizView,
} from '@techpulse/core/shared';
import { Check, Copy, MessageCircle, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { postJson } from '@/lib/client-api';
import { identityHeaders } from '@/lib/device';
import { storyPath } from '@/lib/links';
import { cn } from '@/lib/utils';
import { copyText, openWhatsApp, useShareFlow } from './share-flow';

const LETTERS = ['A', 'B', 'C', 'D'];

/**
 * The quiz (SPEC §11.5): one question at a time with instant feedback, then the score,
 * "Share my score" and the leaderboard. The current quiz is checked by the server (answers
 * locked, one attempt per device); older quizzes are practice mode, checked here.
 */
export function QuizPlayer({
  quiz,
  leaderboard: initialBoard,
  scoreLink,
}: {
  quiz: QuizView;
  leaderboard: LeaderboardEntry[];
  /** Absolute link to this quiz, for the shared score. */
  scoreLink: string;
}) {
  const { askNickname } = useShareFlow();
  const practice = !quiz.isCurrent;
  const total = quiz.questions.length;
  const [answers, setAnswers] = useState<number[]>(quiz.progress?.answers ?? []);
  const [reveals, setReveals] = useState<Array<QuizReveal | null>>(quiz.reveals);
  const [score, setScore] = useState(quiz.progress?.score ?? 0);
  const [index, setIndex] = useState(() => Math.min(quiz.progress?.answers.length ?? 0, total));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [board, setBoard] = useState(initialBoard);
  const [copied, setCopied] = useState(false);

  const done = answers.length >= total;
  const question = quiz.questions[Math.min(index, total - 1)];
  const answered = index < answers.length;
  const reveal = reveals[index] ?? null;

  async function refreshBoard() {
    try {
      const res = await fetch('/api/quiz/current', {
        headers: identityHeaders(),
        cache: 'no-store',
      });
      const data = (await res.json()) as { leaderboard?: LeaderboardEntry[] };
      if (data.leaderboard) setBoard(data.leaderboard);
    } catch {
      // The board just stays as it was.
    }
  }

  async function choose(choice: number) {
    if (busy || answered || done) return;
    setError(null);
    if (practice) {
      const key = reveals[index];
      if (!key) return;
      setAnswers((a) => [...a, choice]);
      if (choice === key.correctIndex) setScore((s) => s + 1);
      return;
    }
    setBusy(true);
    try {
      if (index === 0) await askNickname(); // the leaderboard shows it
      const res = await postJson<QuizAnswerResult>(`/api/quiz/${quiz.id}/attempt`, {
        index,
        choice,
      });
      setAnswers(res.progress.answers);
      setScore(res.progress.score);
      setReveals((prev) => prev.map((r, i) => (i === index ? res : r)));
      if (res.progress.completed) void refreshBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that answer.');
    } finally {
      setBusy(false);
    }
  }

  if (total === 0) return null;

  if (done && index >= total) {
    const text = quizScoreText(score, total, scoreLink);
    return (
      <div data-quiz-result className="rounded-xl border border-border bg-surface p-5 text-center">
        <p className="font-mono text-xs text-muted">{practice ? 'Practice round' : 'Your score'}</p>
        <p className="mt-1 text-4xl font-semibold">
          {score}
          <span className="text-muted">/{total}</span>
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            data-action="share-score"
            onClick={() => void openWhatsApp(text)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            <MessageCircle aria-hidden className="size-4" />
            Share my score
          </button>
          <button
            type="button"
            onClick={() => void copyText(text).then(setCopied)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-4 text-sm hover:bg-surface-2"
          >
            <Copy aria-hidden className="size-4" />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setIndex(0)}
          className="mt-3 text-xs text-muted underline underline-offset-2 hover:text-fg"
        >
          Review the answers
        </button>
        {practice ? (
          <p className="mt-4 text-xs text-muted">
            Practice mode: older quizzes aren’t on the leaderboard.
          </p>
        ) : (
          <Leaderboard entries={board} className="mt-5 text-left" />
        )}
      </div>
    );
  }

  return (
    <>
      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-xs text-muted">
            Question {index + 1} of {total}
            {practice && ' · practice'}
          </p>
          <p className="font-mono text-xs text-muted">Score {score}</p>
        </div>
        <ol aria-hidden className="mt-2 flex gap-1">
          {quiz.questions.map((_, i) => (
            <li
              key={i}
              className={cn(
                'h-1 flex-1 rounded-full',
                i < answers.length
                  ? answers[i] === reveals[i]?.correctIndex
                    ? 'bg-ok'
                    : 'bg-bad'
                  : i === index
                    ? 'bg-accent'
                    : 'bg-surface-2',
              )}
            />
          ))}
        </ol>

        <h2 data-quiz-question className="mt-4 text-lg leading-snug font-semibold">
          {question?.question}
        </h2>
        <div role="group" aria-label="Options" className="mt-3 grid gap-2">
          {question?.options.map((option, i) => {
            const chosen = answered && answers[index] === i;
            const isAnswer = answered && reveal?.correctIndex === i;
            return (
              <button
                key={i}
                type="button"
                data-quiz-option={i}
                disabled={busy || answered}
                onClick={() => void choose(i)}
                className={cn(
                  'flex min-h-12 items-center gap-3 rounded-lg border px-3 text-left text-sm transition-colors',
                  !answered && 'border-border hover:border-border-strong hover:bg-surface-2',
                  isAnswer && 'border-ok bg-ok/10',
                  chosen && !isAnswer && 'border-bad bg-bad/10',
                  answered && !isAnswer && !chosen && 'border-border opacity-60',
                )}
              >
                <span className="font-mono text-xs text-muted">{LETTERS[i]}</span>
                <span className="flex-1">{option}</span>
                {isAnswer && <Check aria-label="Correct answer" className="size-4 text-ok" />}
                {chosen && !isAnswer && <X aria-label="Your answer" className="size-4 text-bad" />}
              </button>
            );
          })}
        </div>

        {error && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {error}
          </p>
        )}

        {answered && reveal && (
          <div
            data-quiz-feedback
            aria-live="polite"
            className="mt-4 rounded-lg bg-surface-2 p-3 text-sm"
          >
            <p
              className={cn(
                'font-medium',
                answers[index] === reveal.correctIndex ? 'text-ok' : 'text-bad',
              )}
            >
              {answers[index] === reveal.correctIndex ? 'Correct!' : 'Not quite.'}
            </p>
            <p className="mt-1">{reveal.explanation}</p>
            <blockquote className="mt-2 border-l-2 border-accent pl-2 text-xs text-muted">
              “{reveal.supportingSentence}”{reveal.outlet ? ` · ${reveal.outlet}` : ''}
            </blockquote>
            <Link
              href={storyPath(reveal.clusterId)}
              className="mt-2 inline-block text-xs text-accent-text underline underline-offset-2"
            >
              Read the story
            </Link>
          </div>
        )}

        {answered && (
          <button
            type="button"
            data-action="next-question"
            onClick={() =>
              setIndex((i) => Math.min(i + 1, answers.length >= total ? total : answers.length))
            }
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            {index + 1 >= total ? 'See your score' : 'Next question'}
          </button>
        )}
      </div>
      {/* The one leaderboard on the page: it moves into the result card at the end. */}
      {!practice && board.length > 0 && <Leaderboard entries={board} className="mt-8" />}
    </>
  );
}

export function Leaderboard({
  entries,
  className,
}: {
  entries: LeaderboardEntry[];
  className?: string;
}) {
  return (
    <section aria-labelledby="board-title" className={className}>
      <h2 id="board-title" className="text-sm font-semibold tracking-wide uppercase">
        Leaderboard
      </h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No one has finished yet. Be the first.</p>
      ) : (
        <ol
          data-leaderboard
          className="mt-2 divide-y divide-border rounded-lg border border-border"
        >
          {entries.map((e, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-6 font-mono text-muted">{e.rank}</span>
              <span className="flex-1 truncate">{e.nickname ?? 'Anonymous'}</span>
              <span className="font-mono">
                {e.score}/{e.total}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
