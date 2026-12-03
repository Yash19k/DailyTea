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
