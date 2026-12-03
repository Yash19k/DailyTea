import { loadRankInputs, scoreClusters } from '../ranking/rank';
import { getSetting, setSetting } from '../settings';
import type { RankingPreview, RankingWeights } from '../shared/admin';

/**
 * The admin ranking sliders (SPEC §11.7): the top 10 under proposed weights next to the
 * saved ones, from the same rows the rank job scores. Nothing is written until saved.
 */

const SAVED_DEPTH = 50;

export async function rankingPreview(
  weights: RankingWeights,
  opts: { now?: Date; limit?: number } = {},
): Promise<RankingPreview> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 10;
  const [inputs, saved, topicBoosts] = await Promise.all([
    loadRankInputs(now),
    getSetting('ranking_weights'),
    getSetting('topic_boosts'),
  ]);
  const score = (w: RankingWeights) =>
    scoreClusters(inputs.rows, inputs.members, inputs.reactors, now, w, topicBoosts).filter(
      (c) => c.displayed,
    );
  const proposed = score(weights);
  const savedOrder = new Map(
    score(saved)
      .slice(0, SAVED_DEPTH)
      .map((c, i) => [c.id, i + 1]),
  );
  return {
    weights,
    saved,
    considered: proposed.length,
    top: proposed.slice(0, limit).map((c) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      sourceCount: c.sourceCount,
      hotScore: Math.round(c.hotScore * 1000) / 1000,
      whyHot: c.whyHot,
      savedRank: savedOrder.get(c.id) ?? null,
    })),
  };
}

/** Saves the weights; the next rank run (or the one the caller starts) applies them. */
export function saveRankingWeights(weights: RankingWeights): Promise<RankingWeights> {
  return setSetting('ranking_weights', weights);
}
