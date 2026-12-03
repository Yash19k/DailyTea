import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { digests } from '../db/schema';
import { getEnv } from '../env';
import { getTop5 } from '../feed/top5';
import { pushToSubscribers, type PushResult } from '../push/send';
import type {
  DigestItem,
  DigestListItem,
  DigestPostedVia,
  DigestView,
} from '../shared/digest';
import { normalizeNickname } from '../shared/identity';
import { istDateString, resolveDateParam } from '../shared/time';
import { digestText, shareLink } from '../shared/whatsapp';
import { topTrendTerms } from '../trends';
import { NotFoundError, ValidationError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * Daily digest (SPEC §11.1, §10.2): at DIGEST_TIME the job builds it from the current
 * Top 5 and the top 3 rising trend terms, stores it in `digests` and pushes a reminder.
 * No LLM calls: the hooks come from the share picker's snapshot.
 *
 * A posted digest is frozen: rebuilding never changes what the group already received.
 */

type DigestRow = typeof digests.$inferSelect;
type BuiltDigest = Pick<DigestView, 'date' | 'items' | 'trendingTerms' | 'whatsappText'>;

export const DIGEST_PUSH = {
  title: "☀️ Today's Top 5 is ready",
  body: 'Tap to send it to the group.',
} as const;

/** The first non-empty line: a cached WhatsApp blurb can have up to three. */
const firstLine = (text: string | null | undefined): string | null =>
  text
    ?.split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) ?? null;

const siteUrl = () => getEnv().SITE_URL.replace(/\/+$/, '');

function textFor(date: string, items: readonly DigestItem[], trending: readonly string[]): string {
  return digestText({
    siteUrl: siteUrl(),
    date,
    items: items.map((i) => ({ headline: i.title, hook: i.hook, url: i.url })),
    trending,
  });
}

/** What today's digest would be right now (reads the Top 5 and trends; writes nothing). */
export async function buildDigest(now: Date = new Date()): Promise<BuiltDigest> {
  const env = getEnv();
  const date = istDateString(now);
  const [top5, trending] = await Promise.all([getTop5(now), topTrendTerms(3)]);
  const site = siteUrl();
  const items: DigestItem[] = top5.picks.map(({ story, hook }) => ({
    clusterId: story.id,
    title: story.title,
    hook: firstLine(hook ?? story.share.hook),
    url: shareLink(story, env.SHARE_LINK_TARGET, site),
    storyUrl: `${site}/story/${story.id}`,
    sourceCount: story.sourceCount,
    category: story.category,
  }));
  return { date, items, trendingTerms: trending, whatsappText: textFor(date, items, trending) };
}

function toView(row: DigestRow): DigestView {
  return {
    date: row.date,
    status: 'stored',
    items: row.items,
    trendingTerms: row.trendingTerms,
    whatsappText: row.whatsappText,
    updatedAt: row.updatedAt.toISOString(),
    postedAt: row.postedAt?.toISOString() ?? null,
    postedVia: row.postedVia ?? null,
  };
}

async function selectDigest(date: string): Promise<DigestRow | undefined> {
  const [row] = await getDb().select().from(digests).where(eq(digests.date, date));
  return row;
}

/**
 * Stores `built` as its day's digest. A digest that was already posted is left alone.
 * Returns the stored row and whether this call changed it.
 */
export async function saveDigest(
  built: BuiltDigest,
  now: Date = new Date(),
): Promise<{ row: DigestRow; updated: boolean }> {
  const values = {
    clusterIds: built.items.map((i) => i.clusterId),
    trendingTerms: built.trendingTerms,
    items: built.items,
    whatsappText: built.whatsappText,
    updatedAt: now,
  };
  const [written] = await getDb()
    .insert(digests)
    .values({ date: built.date, createdAt: now, ...values })
    .onConflictDoUpdate({ target: digests.date, set: values, setWhere: isNull(digests.postedAt) })
    .returning();
  if (written) return { row: written, updated: true };
  const row = await selectDigest(built.date);
  if (!row) throw new Error(`digest ${built.date} vanished during save`);
  return { row, updated: false };
}

function parseDate(param: string, now: Date): { date: string; today: string } {
  const date = resolveDateParam(param, now);
  if (!date) throw new ValidationError('Use a date like 2026-12-03, or "today".');
  return { date, today: istDateString(now) };
}

/**
 * The digest of `dateParam` (`YYYY-MM-DD` or `today`, IST). Before today's digest is built,
 * a `preview` from the current Top 5 is returned; `materialize` stores it instead (for the
 * bot and admins, so the text they post is the text we keep).
 */
export async function getDigest(
  dateParam: string,
  opts: { now?: Date; materialize?: boolean } = {},
): Promise<DigestView> {
  const now = opts.now ?? new Date();
  const { date, today } = parseDate(dateParam, now);
  const row = await selectDigest(date);
  if (row) return toView(row);
  if (date !== today) throw new NotFoundError(`No digest for ${date}.`);

  const built = await buildDigest(now);
  if (built.items.length === 0) throw new NotFoundError('No stories for a digest yet today.');
  if (opts.materialize) return toView((await saveDigest(built, now)).row);
  return { ...built, status: 'preview', updatedAt: null, postedAt: null, postedVia: null };
}

/** Today's digest, stored if it wasn't yet (posting needs a stored text). */
async function storedDigest(dateParam: string, now: Date): Promise<DigestRow> {
  const view = await getDigest(dateParam, { now, materialize: true });
  const row = await selectDigest(view.date);
  if (!row) throw new NotFoundError(`No digest for ${view.date}.`);
  return row;
}

export interface PostedResult {
  digest: DigestView;
  /** True when someone had already posted it: nothing changed (idempotent). */
  alreadyPosted: boolean;
}

/**
 * Marks the digest as posted and records a share of each of its stories (out of the Top 5
 * for a week, "Shared by …"), in one transaction, once.
 */
async function postDigest(
  dateParam: string,
  by: { via: DigestPostedVia; deviceId: string | null; nickname: string | null; now: Date },
): Promise<PostedResult> {
  const row = await storedDigest(dateParam, by.now);
  const nickname = by.via === 'bot' ? null : normalizeNickname(by.nickname);
  const channel = by.via === 'bot' ? 'bot' : 'whatsapp';
  return getDb().transaction(async (tx) => {
    const [updated] = await tx
      .update(digests)
      .set({ postedAt: by.now, postedVia: by.via })
      .where(and(eq(digests.id, row.id), isNull(digests.postedAt)))
      .returning();
    if (!updated) {
      const [current] = await tx.select().from(digests).where(eq(digests.id, row.id));
      return { digest: toView(current ?? row), alreadyPosted: true };
    }
    // Clusters can't vanish while a digest references them (cleanup keeps them).
    await tx.execute(sql`
      insert into shares (cluster_id, nickname, device_id, channel, shared_at)
      select c.id, ${nickname}, ${by.deviceId}, ${channel}, ${by.now}
      from clusters c
      where c.id::text in (select jsonb_array_elements_text(${JSON.stringify(updated.clusterIds)}::jsonb))`);
    return { digest: toView(updated), alreadyPosted: false };
  });
}

/** `POST /api/digest/[date]/posted`: the bot (or an admin) posted it to the group. */
export function markDigestPosted(
  dateParam: string,
  via: DigestPostedVia,
  now: Date = new Date(),
): Promise<PostedResult> {
  return postDigest(dateParam, { via, deviceId: null, nickname: null, now });
}

/**
 * "Posted it to the group?" → Yes on the digest page: like a story share (SPEC §10.1), and
 * the digest counts as posted, so the optional bot won't post it again.
 */
export function recordDigestShare(input: {
  date: string;
  deviceId: string | null;
  nickname: string | null;
  now?: Date;
}): Promise<PostedResult> {
  return postDigest(input.date, {
    via: 'manual',
    deviceId: input.deviceId,
    nickname: input.nickname,
    now: input.now ?? new Date(),
  });
}

/** The archive: newest first, `before` (a date) pages back. */
export async function listDigests(
  opts: { limit?: number; before?: string } = {},
): Promise<DigestListItem[]> {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const rows = await getDb()
    .select({
      date: digests.date,
      items: digests.items,
      postedAt: digests.postedAt,
      postedVia: digests.postedVia,
    })
    .from(digests)
    .where(opts.before ? lt(digests.date, opts.before) : undefined)
    .orderBy(desc(digests.date))
    .limit(limit);
  return rows.map((r) => ({
    date: r.date,
    titles: r.items.map((i) => i.title),
    postedAt: r.postedAt?.toISOString() ?? null,
    postedVia: r.postedVia ?? null,
  }));
}

export interface DigestRunResult {
  date: string;
  items: number;
  trending: string[];
  updated: boolean;
  posted: boolean;
  push: PushResult | null;
  skipped?: string;
}

/**
 * The digest job (DIGEST_TIME): build, store, and push the reminder once a day to
 * subscribers who want it. `push: false` rebuilds only (the admin's button).
 */
export async function runDigest(opts: { now?: Date; push?: boolean } = {}): Promise<DigestRunResult> {
  const now = opts.now ?? new Date();
  const built = await buildDigest(now);
  const base = { date: built.date, items: built.items.length, trending: built.trendingTerms };
  if (built.items.length === 0) {
    return { ...base, updated: false, posted: false, push: null, skipped: 'no stories yet' };
  }
  const { row, updated } = await saveDigest(built, now);
  let push: PushResult | null = null;
  if (opts.push !== false && !row.pushSentAt) {
    push = await pushToSubscribers((prefs) => prefs.digest, {
      ...DIGEST_PUSH,
      url: '/digest/today',
      tag: `digest-${built.date}`,
    });
    if (!push.skipped) {
      await getDb().update(digests).set({ pushSentAt: now }).where(eq(digests.id, row.id));
    }
    getLogger('digest').info({ date: built.date, push }, 'digest reminder pushed');
  }
  return { ...base, updated, posted: Boolean(row.postedAt), push };
}
