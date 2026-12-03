import type { Quiz } from '@techpulse/core/db';
import { listQuizzes, quizLeaderboard, quizView } from '@techpulse/core/quiz';
import { DEVICE_COOKIE, formatDigestDate, isDeviceId } from '@techpulse/core/shared';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { siteUrl } from '@/lib/server';
import { QuizPlayer } from './quiz-player';

/** A quiz page (current or practice), with the list of other weeks. Server component. */
export async function QuizScreen({ quiz }: { quiz: Quiz }) {
  const device = (await cookies()).get(DEVICE_COOKIE)?.value;
  const [view, leaderboard, all] = await Promise.all([
    quizView(quiz, isDeviceId(device) ? device : null),
    quizLeaderboard(quiz.id),
    listQuizzes(12),
  ]);
  const others = all.filter((q) => q.id !== quiz.id);

  return (
    <div className="mx-auto mt-6 max-w-2xl">
      <p className="font-mono text-xs text-muted">Weekly quiz</p>
      <h1 className="mt-1 text-2xl font-semibold">Week of {formatDigestDate(quiz.weekStart)}</h1>
      <p className="mt-1 text-sm text-muted">
        {view.isCurrent
          ? `${view.questions.length} questions from this week’s top stories. One try per device; answers lock once picked.`
          : 'Practice mode: an older quiz, not on the leaderboard.'}
      </p>

      <div className="mt-5">
        {view.questions.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted">
            This quiz has no questions.
          </p>
        ) : (
          <QuizPlayer
            quiz={view}
            leaderboard={leaderboard}
            scoreLink={`${siteUrl()}/quiz/${quiz.weekStart}`}
          />
        )}
      </div>

      {others.length > 0 && (
        <section aria-labelledby="past-title" className="mt-9">
          <h2 id="past-title" className="text-sm font-semibold tracking-wide uppercase">
            Other weeks
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {others.map((q) => (
              <li key={q.id}>
                <Link
                  href={`/quiz/${q.weekStart}`}
                  className="inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-surface-2"
                >
                  {formatDigestDate(q.weekStart)}
                  <span className="ml-1.5 font-mono text-[11px] text-muted">
                    · {q.players} played
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function NoQuizYet() {
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <p className="font-mono text-sm text-accent-text">Weekly quiz</p>
      <h1 className="mt-1 text-xl font-semibold">The first quiz is on its way</h1>
      <p className="mt-2 text-sm text-muted">
        Every Sunday at 10:00 IST, 10 questions on the week’s top stories. Come back then and see
        who in the group kept up.
      </p>
      <Link
        href="/"
        className="mt-5 inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
      >
        Catch up on this week
      </Link>
    </div>
  );
}
