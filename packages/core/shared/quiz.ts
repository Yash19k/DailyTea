/** Client-safe quiz types (SPEC §11.5). */

/** A question as players see it before answering (no answer key). */
export interface QuizQuestionView {
  question: string;
  options: string[];
  clusterId: string;
}

/** The answer key for one question, shown right after it is answered. */
export interface QuizReveal {
  correctIndex: number;
  explanation: string;
  /** The sentence from the coverage that proves the answer. */
  supportingSentence: string;
  outlet: string | null;
  clusterId: string;
}

export interface QuizProgress {
  /** This device's choices so far, in question order (answers are locked). */
  answers: number[];
  score: number;
  completed: boolean;
}

export interface QuizView {
  id: number;
  /** Monday (IST) of the week the quiz covers. */
  weekStart: string;
  /** The latest quiz: answers are checked by the server and count for the leaderboard. */
  isCurrent: boolean;
  questions: QuizQuestionView[];
  progress: QuizProgress | null;
  /** Answer keys this device may see: the ones it answered (all of them in practice mode). */
  reveals: Array<QuizReveal | null>;
}

export interface QuizAnswerResult extends QuizReveal {
  index: number;
  choice: number;
  correct: boolean;
  progress: QuizProgress;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string | null;
  score: number;
  total: number;
  at: string;
}

export interface QuizListItem {
  id: number;
  weekStart: string;
  questions: number;
  players: number;
}

/** "Share my score" (SPEC §11.5). */
export function quizScoreText(score: number, total: number, link: string): string {
  return `I got ${score}/${total} on this week's TechPulse quiz 🧠 ${link}`;
}
