import type { Category } from '../shared/categories';

/**
 * "Top 5 to share today" selection (SPEC §6.3), pure so the constraints are unit-tested:
 * share_score = 0.55 · hot_norm + 0.45 · llm_norm; max 2 per category; nothing too close
 * to a story shared in the last 3 days; at least one "learnable" item (Research or Dev
 * Tools) when one scores ≥ 0.5; and stability: the previous snapshot's items stay unless a
 * newcomer beats one by ≥ 10 %.
 */

export const SHARE_PICKS = 5;
export const SHARE_CANDIDATES = 30;
export const SHARE_CANDIDATE_HOURS = 36;
export const SHARED_COOLDOWN_DAYS = 7;
export const SHARE_SIMILAR_DAYS = 3;

export const SHARE_RULES = {
  hotWeight: 0.55,
  llmWeight: 0.45,
  maxPerCategory: 2,
  /** Cosine similarity to a recently shared story that disqualifies a candidate. */
  maxSharedSimilarity: 0.8,
  /** Title Jaccard used instead when either story has no vector (lexical mode). */
  maxSharedJaccard: 0.5,
  learnableMinScore: 0.5,
  /** A newcomer replaces a previous pick only when it scores ≥ 10 % higher. */
  stabilityMargin: 0.1,
} as const;

export const LEARNABLE_CATEGORIES: ReadonlySet<Category> = new Set<Category>([
  'Research',
  'Dev Tools & Open Source',
]);

export interface ShareRubricScores {
  novelty: number;
  impact: number;
  talkability: number;
  relevance: number;
}

/** 0–1. Without a rubric (LLM unavailable) the hot percentile alone decides. */
export function shareScore(hotDisplay: number, rubric: ShareRubricScores | null): number {
  const hotNorm = Math.min(1, Math.max(0, hotDisplay / 100));
  if (!rubric) return hotNorm;
  const llmNorm = (rubric.novelty + rubric.impact + rubric.talkability + rubric.relevance) / 40;
  return (
    SHARE_RULES.hotWeight * hotNorm + SHARE_RULES.llmWeight * Math.min(1, Math.max(0, llmNorm))
  );
}

export interface ShareCandidate {
  id: string;
  category: Category;
  hotDisplay: number;
  score: number;
  /** The LLM said not to share it (ad, minor bump, rumor…). */
  skipReason: string | null;
  /** Highest cosine similarity to a story shared in the last 3 days (both have vectors). */
  sharedCosine: number | null;
  /** Highest title Jaccard to a recently shared story where either side has no vector. */
  sharedJaccard: number | null;
  /** Shared after being picked today: stays in today's list as "done" (see pickShares). */
  pinned?: boolean;
}

export type ExclusionReason = 'llm_skip' | 'similar_to_shared';

export interface PickResult<C extends ShareCandidate> {
  picks: C[];
  excluded: Array<{ id: string; reason: ExclusionReason }>;
}

const byScore = (a: ShareCandidate, b: ShareCandidate) =>
  b.score - a.score || b.hotDisplay - a.hotDisplay || a.id.localeCompare(b.id);

function exclusion(c: ShareCandidate): ExclusionReason | null {
  if (c.skipReason) return 'llm_skip';
  if ((c.sharedCosine ?? 0) >= SHARE_RULES.maxSharedSimilarity) return 'similar_to_shared';
  if ((c.sharedJaccard ?? 0) >= SHARE_RULES.maxSharedJaccard) return 'similar_to_shared';
  return null;
}

/**
 * Picks up to `size` stories. `previousIds` are the last snapshot's picks (kept unless
 * beaten by ≥ 10 %); `pinned` candidates (shared since they were picked today) always stay.
 */
export function pickShares<C extends ShareCandidate>(
  candidates: readonly C[],
  previousIds: readonly string[],
  size: number = SHARE_PICKS,
): PickResult<C> {
  const excluded: PickResult<C>['excluded'] = [];
  const eligible: C[] = [];
  for (const c of candidates) {
    const reason = c.pinned ? null : exclusion(c);
    if (reason) excluded.push({ id: c.id, reason });
    else eligible.push(c);
  }
  eligible.sort(byScore);

  const picks: C[] = [];
  const perCategory = new Map<Category, number>();
  const count = (cat: Category) => perCategory.get(cat) ?? 0;
  const add = (c: C) => {
    picks.push(c);
    perCategory.set(c.category, count(c.category) + 1);
  };
  const remove = (c: C) => {
    picks.splice(picks.indexOf(c), 1);
    perCategory.set(c.category, count(c.category) - 1);
  };
  const fits = (c: C) => count(c.category) < SHARE_RULES.maxPerCategory;

  // 1. Pinned (already shared today), then the previous picks, best first.
  const previous = new Set(previousIds);
  for (const c of eligible.filter((c) => c.pinned)) if (picks.length < size) add(c);
  for (const c of eligible) {
    if (!c.pinned && previous.has(c.id) && picks.length < size && fits(c)) add(c);
  }
  // 2. Free slots go to the best newcomers.
  for (const c of eligible) {
    if (picks.length >= size) break;
    if (!picks.includes(c) && fits(c)) add(c);
  }
  // 3. A newcomer replaces the weakest replaceable pick only if it beats it by the margin.
  //    The only learnable pick is protected (rule 4 would just bring it back).
  const isLearnable = (p: ShareCandidate) => LEARNABLE_CATEGORIES.has(p.category);
  const isProtected = (p: C, newcomer: C) =>
    isLearnable(p) &&
    !isLearnable(newcomer) &&
    p.score >= SHARE_RULES.learnableMinScore &&
    picks.filter(isLearnable).length === 1;
  for (const c of eligible) {
    if (picks.includes(c)) continue;
    const replaceable = picks.filter(
      (p) => !p.pinned && (p.category === c.category || fits(c)) && !isProtected(p, c),
    );
    const weakest = replaceable.sort((a, b) => a.score - b.score)[0];
    if (weakest && c.score >= weakest.score * (1 + SHARE_RULES.stabilityMargin)) {
      remove(weakest);
      add(c);
    }
  }
  // 4. At least one learnable story when one is good enough.
  if (!picks.some((p) => LEARNABLE_CATEGORIES.has(p.category))) {
    const learnable = eligible.find(
      (c) =>
        LEARNABLE_CATEGORIES.has(c.category) &&
        !picks.includes(c) &&
        c.score >= SHARE_RULES.learnableMinScore,
    );
    if (learnable) {
      if (picks.length >= size) {
        const weakest = picks.filter((p) => !p.pinned).sort((a, b) => a.score - b.score)[0];
        if (weakest) {
          remove(weakest);
          add(learnable);
        }
      } else add(learnable);
    }
  }
  picks.sort(byScore);
  return { picks, excluded };
}
