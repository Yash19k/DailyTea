import { getQuiz } from '@techpulse/core/quiz';
import { formatDigestDate, isDateString } from '@techpulse/core/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { QuizScreen } from '@/components/quiz-screen';

type Params = { params: Promise<{ week: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { week } = await params;
  if (!isDateString(week)) return { title: 'Weekly quiz' };
  return {
    title: `Quiz · week of ${formatDigestDate(week)}`,
    description: 'Ten questions on the week’s top AI and tech stories. How many can you get?',
  };
}

/** One week's quiz: the current one counts, older ones are practice (SPEC §11.5). */
export default async function QuizWeekPage({ params }: Params) {
  const { week } = await params;
  const quiz = isDateString(week) ? await getQuiz(week) : null;
  if (!quiz) notFound();
  return <QuizScreen quiz={quiz} />;
}
