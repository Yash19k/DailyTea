/** Client-safe: no Node imports in this folder. */

export const CATEGORIES = [
  'AI & LLMs',
  'Research',
  'Big Tech',
  'Startups & Funding',
  'Dev Tools & Open Source',
  'Cloud & AWS',
  'Security',
  'Gadgets & Hardware',
  'India Tech',
  'Policy & Regulation',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_SLUGS: Record<Category, string> = {
  'AI & LLMs': 'ai',
  Research: 'research',
  'Big Tech': 'big-tech',
  'Startups & Funding': 'startups',
  'Dev Tools & Open Source': 'dev-tools',
  'Cloud & AWS': 'cloud',
  Security: 'security',
  'Gadgets & Hardware': 'hardware',
  'India Tech': 'india',
  'Policy & Regulation': 'policy',
};

export const CATEGORY_SHORT: Record<Category, string> = {
  'AI & LLMs': 'AI',
  Research: 'Research',
  'Big Tech': 'Big Tech',
  'Startups & Funding': 'Startups',
  'Dev Tools & Open Source': 'Dev Tools',
  'Cloud & AWS': 'Cloud',
  Security: 'Security',
  'Gadgets & Hardware': 'Hardware',
  'India Tech': 'India',
  'Policy & Regulation': 'Policy',
};

const BY_SLUG = new Map(Object.entries(CATEGORY_SLUGS).map(([c, s]) => [s, c as Category]));

export function categoryFromSlug(slug: string | null | undefined): Category | undefined {
  return slug ? BY_SLUG.get(slug) : undefined;
}

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);
}

/** SPEC §6.1 topic boosts (admin-editable copy lives in `settings`). */
export const DEFAULT_TOPIC_BOOSTS: Record<Category, number> = {
  'AI & LLMs': 1.3,
  'Cloud & AWS': 1.15,
  Research: 1.1,
  'India Tech': 1.1,
  'Dev Tools & Open Source': 1.1,
  'Big Tech': 1.0,
  'Startups & Funding': 1.0,
  Security: 1.0,
  'Gadgets & Hardware': 1.0,
  'Policy & Regulation': 1.0,
};

/** Categories that count as "learnable" for the Top 5 rule (SPEC §6.3.4). */
export const LEARNABLE_CATEGORIES: ReadonlySet<Category> = new Set([
  'Research',
  'Dev Tools & Open Source',
]);
