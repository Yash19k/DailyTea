import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { shares } from '../db/schema';
import type { ShareChannel } from '../shared/domain';
import type { LastShared } from '../shared/feed';
import { normalizeNickname } from '../shared/identity';
import { NotFoundError } from '../util/errors';

/**
 * "Posted it to the group?" → Yes (SPEC §10.1). Honor-based: WhatsApp can't tell us the
 * message was sent. A share keeps the story out of future Top 5 picks for 7 days and shows
 * "Shared by {nickname}".
 */
export async function recordShare(input: {
  clusterId: string;
  deviceId: string | null;
  nickname: string | null;
  channel: Exclude<ShareChannel, 'bot'>;
  now?: Date;
}): Promise<LastShared> {
  const now = input.now ?? new Date();
  const nickname = normalizeNickname(input.nickname);
  const db = getDb();
  const { rows } = await db.execute<{ id: string }>(
    sql`select id::text as id from clusters where id = ${input.clusterId}::uuid`,
  );
  if (rows.length === 0) throw new NotFoundError('Story not found');
  await db.insert(shares).values({
    clusterId: input.clusterId,
    deviceId: input.deviceId,
    nickname,
    channel: input.channel,
    sharedAt: now,
  });
  return { nickname, at: now.toISOString() };
}

type ShareRow = { cluster_id: string; nickname: string | null; shared_at: Date | string };

/** The latest share of each story in `ids`. */
export async function lastSharesOf(ids: readonly string[]): Promise<Map<string, LastShared>> {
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
