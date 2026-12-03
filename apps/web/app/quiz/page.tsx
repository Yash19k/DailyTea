import { getQuiz } from '@techpulse/core/quiz';
import type { Metadata } from 'next';
import { NoQuizYet, QuizScreen } from '@/components/quiz-screen';

export const metadata: Metadata = {
  title: 'Weekly quiz',
  description: 'Ten questions on the week’s top AI and tech stories. How many can you get?',
};

/** The current weekly quiz (SPEC §8.2, §11.5). */
export default async function QuizPage() {
  const quiz = await getQuiz();
  return quiz ? <QuizScreen quiz={quiz} /> : <NoQuizYet />;
}
