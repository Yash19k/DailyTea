import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { cardsById } from '../feed/cards';
import {
  reactionCounts,
  REACTION_EMOJIS,
  type ReactionCounts,
  type ReactionEmoji,
  type Reactor,
} from '../shared/domain';
import type { StoryCardData } from '../shared/feed';
import { normalizeNickname } from '../shared/identity';
import { NotFoundError } from '../util/errors';

/**
 * Reactions (SPEC §11.2): 🔥 hot · 🤯 mind-blown · 👀 watching · 🧠 learned, one of each per
 * device and story. Unique reactors feed the hot score's group boost (ranking/rank.ts).
 */

export interface ReactionState {
  counts: ReactionCounts;
  /** This device's reactions on the story. */
  mine: ReactionEmoji[];
}

const asDate = (v: Date | string) => (v instanceof Date ? v : new Date(v));

export async function reactionState(
  clusterId: string,
  deviceId: string | null,
): Promise<ReactionState> {
  const { rows } = await getDb().execute<{ emoji: string; n: number; mine: boolean }>(sql`
    select emoji, count(*)::int as n, bool_or(device_id = ${deviceId ?? ''}) as mine
    from reactions where cluster_id = ${clusterId}::uuid
    group by emoji`);
  return {
    counts: reactionCounts(Object.fromEntries(rows.map((r) => [r.emoji, r.n]))),
    mine: REACTION_EMOJIS.filter((e) => rows.some((r) => r.emoji === e && r.mine)),
  };
}

/** Turns one reaction on or off (idempotent either way) and returns the story's state. */
export async function setReaction(input: {
  clusterId: string;
  deviceId: string;
  nickname: string | null;
  emoji: ReactionEmoji;
  on: boolean;
  now?: Date;
}): Promise<ReactionState> {
  const db = getDb();
  const { rows } = await db.execute<{ id: string }>(
    sql`select id::text as id from clusters where id = ${input.clusterId}::uuid`,
  );
  if (rows.length === 0) throw new NotFoundError('Story not found');
  if (input.on) {
    await db.execute(sql`
      insert into reactions (cluster_id, device_id, nickname, emoji, created_at)
      values (${input.clusterId}::uuid, ${input.deviceId}, ${normalizeNickname(input.nickname)},
              ${input.emoji}, ${input.now ?? new Date()})
      on conflict (cluster_id, device_id, emoji) do nothing`);
  } else {
    await db.execute(sql`
      delete from reactions
      where cluster_id = ${input.clusterId}::uuid and device_id = ${input.deviceId}
        and emoji = ${input.emoji}`);
  }
  return reactionState(input.clusterId, input.deviceId);
}

/** Who reacted on a story, one row per device, latest first. Device ids never leave here. */
export async function reactorsOf(clusterId: string, limit = 50): Promise<Reactor[]> {
  const { rows } = await getDb().execute<{
    nickname: string | null;
    emojis: string[];
    at: Date | string;
  }>(sql`
    select (array_agg(nickname order by created_at desc))[1] as nickname,
           array_agg(emoji order by created_at) as emojis, max(created_at) as at
    from reactions where cluster_id = ${clusterId}::uuid
    group by device_id
    order by max(created_at) desc, device_id
    limit ${limit}`);
  return rows.map((r) => ({
    nickname: r.nickname,
    emojis: REACTION_EMOJIS.filter((e) => r.emojis.includes(e)),
    at: asDate(r.at).toISOString(),
  }));
}

export interface GroupPick {
  story: StoryCardData;
  /** Devices that reacted in the window. */
  reactors: number;
}

export const GROUP_PICKS_HOURS = 48;

/** "Group picks" (SPEC §11.2): stories with the most reactors in the last 48 h. */
export async function groupPicks(opts: { now?: Date; limit?: number } = {}): Promise<GroupPick[]> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - GROUP_PICKS_HOURS * 3_600_000);
  const { rows } = await getDb().execute<{ cluster_id: string; reactors: number }>(sql`
    select r.cluster_id::text as cluster_id, count(distinct r.device_id)::int as reactors
    from reactions r join clusters c on c.id = r.cluster_id
    where r.created_at >= ${since} and r.created_at <= ${now}
    group by r.cluster_id
    order by reactors desc, max(r.created_at) desc
    limit ${opts.limit ?? 10}`);
  const reactorsById = new Map(rows.map((r) => [r.cluster_id, r.reactors]));
  const cards = await cardsById(rows.map((r) => r.cluster_id));
  return cards.map((story) => ({ story, reactors: reactorsById.get(story.id) ?? 0 }));
}

export interface ShareRecord {
  id: number;
  clusterId: string;
  title: string;
  nickname: string | null;
  channel: 'whatsapp' | 'copy' | 'bot';
  at: string;
}

/** The shared history (SPEC §11.2): what was shared, by whom and when; `before` pages back. */
export async function shareHistory(
  opts: { limit?: number; before?: Date } = {},
): Promise<ShareRecord[]> {
  const before = opts.before ?? new Date('9999-12-31T00:00:00Z');
  const { rows } = await getDb().execute<{
    id: number;
    cluster_id: string;
    title: string;
    nickname: string | null;
    channel: ShareRecord['channel'];
    shared_at: Date | string;
  }>(sql`
    select sh.id::int as id, sh.cluster_id::text as cluster_id, c.title, sh.nickname,
           sh.channel, sh.shared_at
    from shares sh join clusters c on c.id = sh.cluster_id
    where sh.shared_at < ${before}
    order by sh.shared_at desc, sh.id desc
    limit ${Math.min(Math.max(opts.limit ?? 50, 1), 200)}`);
  return rows.map((r) => ({
    id: r.id,
    clusterId: r.cluster_id,
    title: r.title,
    nickname: r.nickname,
    channel: r.channel,
    at: asDate(r.shared_at).toISOString(),
  }));
}

/** Admin: removes a nickname's reactions and/or shares (case-insensitive). */
export async function purgeByNickname(
  nickname: string,
  what: { reactions?: boolean; shares?: boolean } = { reactions: true, shares: true },
): Promise<{ reactions: number; shares: number }> {
  const name = normalizeNickname(nickname);
  if (!name) return { reactions: 0, shares: 0 };
  const db = getDb();
  const reactions = what.reactions
    ? ((await db.execute(sql`delete from reactions where lower(nickname) = lower(${name})`))
        .rowCount ?? 0)
    : 0;
  const shares = what.shares
    ? ((await db.execute(sql`delete from shares where lower(nickname) = lower(${name})`))
        .rowCount ?? 0)
    : 0;
  return { reactions, shares };
}
