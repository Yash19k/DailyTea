/** Titles of the synthetic stories seeded by `seed.ts` (no imports: the specs load this file). */
export const E2E_STORIES = {
  dots: 'OpenAI ships Dots, an agent that books travel for you',
  breach: 'Hospital chain reports a data breach affecting 1.2 million patients',
  model: 'Researchers release an open 7B model for Indian languages',
  graviton: 'AWS launches a cheaper Graviton instance for small workloads',
} as const;

export type E2EStory = keyof typeof E2E_STORIES;

/** The share picker's hooks in the seeded Top 5 snapshot. */
export const E2E_HOOKS: Record<E2EStory, string> = {
  dots: 'It plans and books whole trips on its own',
  breach: 'Patient records from 40 hospitals were exposed',
  model: 'Open weights that speak 12 Indian languages',
  graviton: 'Arm servers for side projects just got cheaper',
};

/** The cached TL;DR of the Dots story (the other stories have none). */
export const E2E_DOTS_TLDR = {
  bullets: [
    'Dots books flights and hotels for you.',
    'It is free in the US first.',
    'A paid tier follows next year.',
  ],
  bottomLine: 'Agents are moving from demos to real bookings.',
} as const;

/** This week's seeded quiz: three questions about the stories above. */
export const E2E_QUIZ = [
  {
    story: 'dots',
    question: 'What does OpenAI’s new Dots agent do?',
    options: ['Books travel for you', 'Writes code reviews', 'Edits videos', 'Plays chess'],
    correctIndex: 0,
    explanation: 'Dots plans and books whole trips on its own.',
    supportingSentence: 'Dots books flights and hotels for you.',
  },
  {
    story: 'breach',
    question: 'How many patients did the hospital data breach affect?',
    options: ['12,000', '120,000', '1.2 million', '12 million'],
    correctIndex: 2,
    explanation: 'The chain reported 1.2 million affected patients.',
    supportingSentence: 'Hospital chain reports a data breach affecting 1.2 million patients.',
  },
  {
    story: 'graviton',
    question: 'What did AWS launch for small workloads?',
    options: ['A free database', 'A cheaper Graviton instance', 'A new region', 'A GPU cluster'],
    correctIndex: 1,
    explanation: 'A cheaper Arm-based Graviton instance.',
    supportingSentence: 'AWS launches a cheaper Graviton instance for small workloads.',
  },
] as const satisfies ReadonlyArray<{
  story: E2EStory;
  question: string;
  options: readonly [string, string, string, string];
  correctIndex: number;
  explanation: string;
  supportingSentence: string;
}>;

/** A rising-trends snapshot (the trends job's output). */
export const E2E_TRENDS = [
  {
    entity: 'Dots',
    count24h: 3,
    baselineDaily: 0,
    risingScore: 3,
    sparkline: [0, 0, 0, 0, 0, 0, 3],
  },
  {
    entity: 'Graviton',
    count24h: 2,
    baselineDaily: 0.5,
    risingScore: 1.2,
    sparkline: [0, 1, 0, 0, 1, 0, 2],
  },
] as const;
