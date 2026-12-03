import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import {
  istDateString,
  startOfZonedDay,
  type StoryCardData,
  type Top5,
  type TopPick,
} from '../shared';
import { cardsById, selectCards, STORY_AT, toCard } from './cards';

export const TOP5_SIZE = 5;
/** SPEC §6.3 candidate rules, used for the fallback before the share picker has run today. */
const CANDIDATE_HOURS = 36;
const SHARED_COOLDOWN_DAYS = 7;
const MAX_PER_CATEGORY = 2;

type PickRow = { cluster_id: string; rank: number; hook: string | null };
type ShareRow = { cluster_id: string; nickname: string | null; shared_at: Date | string };

async function lastShares(ids: readonly string[]): Promise<Map<string, TopPick['lastShared']>> {
  if (ids.length === 0) return new Map();
  const { rows } = await getDb().execute<ShareRow>(sql`
    select distinct on (cluster_id) cluster_id::text as cluster_id, nickname, shared_at
    from shares
    where cluster_id::text in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
    order by cluster_id, shared_at desc`);
  return new Map(
    rows.map((r) => [
      r.cluster_id,
      {
        nickname: r.nickname,
        at: (r.shared_at instanceof Date ? r.shared_at : new Date(r.shared_at)).toISOString(),
      },
    ]),
  );
}

/** Hottest eligible stories, at most two per category (the picker without the LLM). */
async function hotFallback(now: Date): Promise<Array<{ story: StoryCardData; hook: null }>> {
  const since = new Date(now.getTime() - CANDIDATE_HOURS * 3_600_000);
  const sharedSince = new Date(now.getTime() - SHARED_COOLDOWN_DAYS * 86_400_000);
  const rows = await selectCards({
    where: sql`c.is_tech_relevant and not c.is_promotional and c.hot_score > 0
      and c.first_seen_at >= ${since} and ${STORY_AT} >= ${since}
      and not exists (select 1 from shares sh
                      where sh.cluster_id = c.id and sh.shared_at >= ${sharedSince})`,
    order: sql`c.hot_score desc, c.id desc`,
    limit: TOP5_SIZE * 4,
  });
  const perCategory = new Map<string, number>();
  const picked: Array<{ story: StoryCardData; hook: null }> = [];
  for (const row of rows) {
    const n = perCategory.get(row.category) ?? 0;
    if (n >= MAX_PER_CATEGORY) continue;
    perCategory.set(row.category, n + 1);
    picked.push({ story: toCard(row), hook: null });
    if (picked.length === TOP5_SIZE) break;
  }
  return picked;
}

/**
 * "Top 5 to share today": the share picker's latest snapshot from today (IST), or, before
 * it has run, the hottest eligible stories.
 */
export async function getTop5(now: Date = new Date()): Promise<Top5> {
  const db = getDb();
  const dayStart = startOfZonedDay(istDateString(now));
  const { rows: snap } = await db.execute<{ at: Date | string | null }>(sql`
    select max(snapshot_at) as at from top_picks
    where snapshot_at >= ${dayStart} and snapshot_at <= ${now}`);
  const at = snap[0]?.at ? new Date(snap[0].at) : null;

  let entries: Array<{ story: StoryCardData; hook: string | null }>;
  if (at) {
    const { rows: picks } = await db.execute<PickRow>(sql`
      select cluster_id::text as cluster_id, rank, hook from top_picks
      where snapshot_at = ${at} order by rank limit ${TOP5_SIZE}`);
    const cards = new Map((await cardsById(picks.map((p) => p.cluster_id))).map((c) => [c.id, c]));
    entries = picks.flatMap((p) => {
      const story = cards.get(p.cluster_id);
      return story ? [{ story, hook: p.hook }] : [];
    });
  } else {
    entries = await hotFallback(now);
  }

  const shared = await lastShares(entries.map((e) => e.story.id));
  return {
    picks: entries.map((e, i) => ({
      rank: i + 1,
      story: e.story,
      hook: e.hook,
      lastShared: shared.get(e.story.id) ?? null,
    })),
    basis: at ? 'picks' : 'hot',
    snapshotAt: at ? at.toISOString() : null,
  };
}
