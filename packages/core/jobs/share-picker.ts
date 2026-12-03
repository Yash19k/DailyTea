import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { clusters, topPicks, type ShareRubric } from '../db/schema';
import { cardsById, selectCards, STORY_AT, toCard } from '../feed/cards';
import { generateJson } from '../llm/client';
import {
  cleanHook,
  SHARE_SYSTEM,
  sharePrompt,
  ShareResponseSchema,
  type ShareInput,
  type ShareItem,
} from '../llm/prompts/share';
import { jaccard, titleTokens } from '../pipeline/lexical';
import {
  pickShares,
  SHARE_CANDIDATE_HOURS,
  SHARE_CANDIDATES,
  SHARE_SIMILAR_DAYS,
  shareScore,
  SHARED_COOLDOWN_DAYS,
  type ShareCandidate,
} from '../ranking/share-picker';
import type { StoryCardData } from '../shared/feed';
import { istDateString, startOfZonedDay } from '../shared/time';
import { pregenerateSummaries, type PregenerateStats } from '../summaries/service';
import { LLMUnavailableError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * The hourly share picker (SPEC §6.3, 08:00–23:00 IST): candidates → one batched LLM
 * rubric → share_score → constraints + stability → a `top_picks` snapshot → pre-generated
 * summaries (TL;DR + WhatsApp blurb for the Top 5, TL;DR for the 20 hottest stories).
 * Without an LLM it still picks, on the hot percentile alone and without hooks.
 */

const HOT_PREGENERATE = 20;
const H = 3_600_000;
const NEUTRAL: Pick<ShareRubric, 'novelty' | 'impact' | 'talkability' | 'relevance'> = {
  novelty: 5,
  impact: 5,
  talkability: 5,
  relevance: 5,
};

interface Scored extends ShareCandidate {
  card: StoryCardData;
  hook: string | null;
  rubric: ShareRubric | null;
}

export interface SharePickerResult {
  snapshotAt: string | null;
  candidates: number;
  /** Rubrics returned by the LLM (0 without one). */
  scored: number;
  llm: boolean;
  llmUnavailable?: string;
  previousSnapshotAt: string | null;
  picks: Array<{ rank: number; id: string; title: string; score: number; hook: string | null }>;
  excluded: Array<{ id: string; reason: string }>;
  summaries?: PregenerateStats;
}

type SimilarityRow = { id: string; cosine: number | null; has_centroid: boolean };
type RecentRow = { id: string; title: string; has_centroid: boolean };

/** Highest similarity of each candidate to stories shared in the last 3 days. */
async function sharedSimilarity(
  ids: readonly string[],
  titles: ReadonlyMap<string, string>,
  now: Date,
): Promise<Map<string, { cosine: number | null; jaccard: number | null }>> {
  const out = new Map<string, { cosine: number | null; jaccard: number | null }>();
  if (ids.length === 0) return out;
  const db = getDb();
  const since = new Date(now.getTime() - SHARE_SIMILAR_DAYS * 24 * H);
  const { rows: recent } = await db.execute<RecentRow>(sql`
    select distinct c.id::text as id, c.title, c.centroid is not null as has_centroid
    from shares s join clusters c on c.id = s.cluster_id
    where s.shared_at >= ${since}`);
  if (recent.length === 0) return out;
  const { rows } = await db.execute<SimilarityRow>(sql`
    with recent as (
      select distinct c.id, c.centroid from shares s join clusters c on c.id = s.cluster_id
      where s.shared_at >= ${since} and c.centroid is not null
    )
    select x.id::text as id, x.centroid is not null as has_centroid,
           (select max(1 - (x.centroid <=> r.centroid)) from recent r where r.id <> x.id) as cosine
    from clusters x
    where x.id::text in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`);
  for (const r of rows) {
    // Lexical fallback for pairs where either story has no vector.
    let lexical: number | null = null;
    const own = titleTokens(titles.get(r.id) ?? '');
    for (const s of recent) {
      if (s.id === r.id || (r.has_centroid && s.has_centroid)) continue;
      lexical = Math.max(lexical ?? 0, jaccard(own, titleTokens(s.title)));
    }
    out.set(r.id, { cosine: r.cosine === null ? null : Number(r.cosine), jaccard: lexical });
  }
  return out;
}

async function scoreWithLLM(
  cards: readonly StoryCardData[],
  now: Date,
): Promise<{ items: Map<string, ShareItem>; error?: string }> {
  const inputs: ShareInput[] = cards.map((c, i) => ({
    id: String(i + 1),
    title: c.title,
    category: c.category,
    sources: c.sourceCount,
    excerpt: c.excerpt ?? '',
  }));
  try {
    const { data } = await generateJson({
      feature: 'share',
      tier: 'fast',
      system: SHARE_SYSTEM,
      prompt: sharePrompt(inputs),
      schema: ShareResponseSchema,
      maxOutputTokens: 6_000,
      now,
    });
    const items = new Map<string, ShareItem>();
    for (const item of data) {
      const card = cards[Number(item.id) - 1];
      if (card && !items.has(card.id)) items.set(card.id, item);
    }
    return { items };
  } catch (err) {
    if (err instanceof LLMUnavailableError) return { items: new Map(), error: err.reason };
    throw err;
  }
}

export async function runSharePicker(
  opts: { now?: Date; pregenerate?: boolean } = {},
): Promise<SharePickerResult> {
  const now = opts.now ?? new Date();
  const db = getDb();
  const log = getLogger('share-picker');
  const since = new Date(now.getTime() - SHARE_CANDIDATE_HOURS * H);
  const sharedSince = new Date(now.getTime() - SHARED_COOLDOWN_DAYS * 24 * H);

  // The previous snapshot (last 24 h) and, if it is from today (IST), its picks that were
  // shared since: those stay in today's list as done.
  const { rows: prevRows } = await db.execute<{ at: Date | string | null }>(sql`
    select max(snapshot_at) as at from top_picks
    where snapshot_at > ${new Date(now.getTime() - 24 * H)} and snapshot_at <= ${now}`);
  const previousAt = prevRows[0]?.at ? new Date(prevRows[0].at) : null;
  let previousIds: string[] = [];
  let pinnedIds: string[] = [];
  const previousHooks = new Map<string, string | null>();
  if (previousAt) {
    const todayStart = startOfZonedDay(istDateString(now));
    const { rows } = await db.execute<{
      id: string;
      hook: string | null;
      shared_today: boolean;
    }>(sql`
      select p.cluster_id::text as id, p.hook,
             exists (select 1 from shares s where s.cluster_id = p.cluster_id
                     and s.shared_at >= ${todayStart}) as shared_today
      from top_picks p where p.snapshot_at = ${previousAt} order by p.rank`);
    previousIds = rows.map((r) => r.id);
    for (const r of rows) previousHooks.set(r.id, r.hook);
    if (previousAt >= todayStart) pinnedIds = rows.filter((r) => r.shared_today).map((r) => r.id);
  }

  const candidateRows = await selectCards({
    where: sql`c.is_tech_relevant and not c.is_promotional and c.hot_score > 0
      and c.first_seen_at >= ${since} and ${STORY_AT} >= ${since}
      and not exists (select 1 from shares sh
                      where sh.cluster_id = c.id and sh.shared_at >= ${sharedSince})`,
    order: sql`c.hot_score desc, c.id desc`,
    limit: SHARE_CANDIDATES,
  });
  const cards = candidateRows.map(toCard);
  const pinnedCards = (await cardsById(pinnedIds)).filter((p) => !cards.some((c) => c.id === p.id));
  const all = [...pinnedCards, ...cards];
  const pinned = new Set(pinnedCards.map((c) => c.id));

  const result: SharePickerResult = {
    snapshotAt: null,
    candidates: cards.length,
    scored: 0,
    llm: false,
    previousSnapshotAt: previousAt?.toISOString() ?? null,
    picks: [],
    excluded: [],
  };
  if (all.length === 0) {
    log.info('no share candidates');
    return result;
  }

  const [llm, similarity] = await Promise.all([
    scoreWithLLM(all, now),
    sharedSimilarity(
      all.map((c) => c.id),
      new Map(all.map((c) => [c.id, c.title])),
      now,
    ),
  ]);
  result.llm = !llm.error;
  result.scored = llm.items.size;
  if (llm.error) result.llmUnavailable = llm.error;

  const scored: Scored[] = all.map((card) => {
    const item = llm.items.get(card.id);
    const rubric: ShareRubric | null = item
      ? {
          novelty: item.novelty,
          impact: item.impact,
          talkability: item.talkability,
          relevance: item.relevance,
          skipReason: item.skip_reason,
          llm: true,
        }
      : llm.error
        ? null
        : { ...NEUTRAL, skipReason: null, llm: false }; // answered, but skipped this item
    const sim = similarity.get(card.id);
    return {
      id: card.id,
      category: card.category,
      hotDisplay: card.hotDisplay,
      score: shareScore(card.hotDisplay, rubric),
      skipReason: item?.skip_reason ? item.skip_reason : null,
      sharedCosine: sim?.cosine ?? null,
      sharedJaccard: sim?.jaccard ?? null,
      pinned: pinned.has(card.id),
      card,
      hook:
        cleanHook(item?.hook ?? '', card.title) ??
        cleanHook(previousHooks.get(card.id) ?? '', card.title),
      rubric,
    };
  });

  const { picks, excluded } = pickShares(scored, previousIds);
  result.excluded = excluded;
  result.picks = picks.map((p, i) => ({
    rank: i + 1,
    id: p.id,
    title: p.card.title,
    score: Number(p.score.toFixed(3)),
    hook: p.hook,
  }));

  await db.transaction(async (tx) => {
    if (picks.length > 0) {
      await tx.insert(topPicks).values(
        picks.map((p, i) => ({
          snapshotAt: now,
          rank: i + 1,
          clusterId: p.id,
          shareScore: p.score,
          hook: p.hook,
          rubric: p.rubric,
        })),
      );
    }
    for (const s of scored) {
      if (!s.rubric?.llm && !s.hook) continue;
      await tx
        .update(clusters)
        .set({
          shareScore: s.score,
          ...(s.hook ? { shareHook: s.hook } : {}),
          ...(s.rubric?.llm ? { llmScoredAt: now } : {}),
        })
        .where(sql`${clusters.id} = ${s.id}::uuid`);
    }
  });
  if (picks.length > 0) result.snapshotAt = now.toISOString();

  if (opts.pregenerate !== false) {
    const { rows: hot } = await db.execute<{ id: string }>(sql`
      select c.id::text as id from clusters c
      where c.hot_score > 0 and c.is_tech_relevant and not c.is_promotional
        and c.last_updated_at >= ${new Date(now.getTime() - 48 * H)}
      order by c.hot_score desc limit ${HOT_PREGENERATE}`);
    result.summaries = await pregenerateSummaries(
      [
        ...picks.map((p) => ({ clusterId: p.id, modes: ['tldr', 'whatsapp'] as const })),
        ...hot.map((h) => ({ clusterId: h.id, modes: ['tldr'] as const })),
      ],
      { now },
    );
  }
  log.info(
    {
      picks: result.picks.length,
      llm: result.llm,
      scored: result.scored,
      excluded: excluded.length,
      summaries: result.summaries,
    },
    'share picker finished',
  );
  return result;
}

export function summarizeSharePicker(r: SharePickerResult): Record<string, unknown> {
  return {
    snapshotAt: r.snapshotAt,
    candidates: r.candidates,
    scored: r.scored,
    llm: r.llm,
    llmUnavailable: r.llmUnavailable ?? null,
    picks: r.picks.map((p) => p.id),
    excluded: r.excluded.length,
    summaries: r.summaries ?? null,
  };
}
