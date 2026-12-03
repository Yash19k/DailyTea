import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { settings, shares } from '../db/schema';
import { getEnv } from '../env';
import { cardsById } from '../feed/cards';
import { pushAdmins } from '../push/admin';
import { BOT_STATES, type BotReport, type BotStatus, type BotStatusView } from '../shared/admin';
import { istDateString } from '../shared/time';
import { shareLink, storyShareText } from '../shared/whatsapp';
import { NotFoundError } from '../util/errors';
import { getLogger } from '../util/logger';

/**
 * The optional WhatsApp bot's status (SPEC §10.3, §11.7). The bot reports to the API
 * (POST /api/bot/status with BOT_TOKEN) when its connection changes and every few minutes,
 * so nothing has to reach into the machine it runs on. A logout pushes the admin's devices.
 */

export const botReportSchema = z.object({
  state: z.enum(BOT_STATES),
  detail: z.string().trim().max(300).nullish(),
  /** The last digest date (IST) the bot posted. */
  lastPostedDate: z.iso.date().nullish(),
  groupConfigured: z.boolean().optional(),
  version: z.string().max(40).nullish(),
});
/** The bot reports every 5 minutes. */
export const HEARTBEAT_STALE_MIN = 20;
const KEY = 'wa_bot_status';

export const BOT_LOGOUT_PUSH = {
  title: 'WhatsApp bot logged out',
  body: 'Re-scan the QR.',
  url: '/admin#bot',
  tag: 'wa-bot',
} as const;

async function readValue<T>(key: string): Promise<T | null> {
  const [row] = await getDb().select().from(settings).where(eq(settings.key, key));
  return row ? (row.value as T) : null;
}

const readStatus = () => readValue<BotStatus>(KEY);

export async function recordBotStatus(
  report: BotReport,
  now: Date = new Date(),
): Promise<{ status: BotStatus; pushed: boolean }> {
  const previous = await readStatus();
  const status: BotStatus = {
    ...report,
    at: now.toISOString(),
    since: previous && previous.state === report.state ? previous.since : now.toISOString(),
  };
  await getDb()
    .insert(settings)
    .values({ key: KEY, value: status, updatedAt: now })
    .onConflictDoUpdate({ target: settings.key, set: { value: status, updatedAt: now } });

  let pushed = false;
  if (report.state === 'logged_out' && previous?.state !== 'logged_out') {
    const result = await pushAdmins(BOT_LOGOUT_PUSH).catch((err: unknown) => {
      getLogger('admin.bot').warn({ err }, 'logout push failed');
      return null;
    });
    pushed = Boolean(result && result.sent > 0);
  }
  return { status, pushed };
}

export async function getBotStatus(now: Date = new Date()): Promise<BotStatusView> {
  const status = await readStatus();
  return {
    enabled: getEnv().ENABLE_WA_BOT,
    status,
    stale: status ? now.getTime() - Date.parse(status.at) > HEARTBEAT_STALE_MIN * 60_000 : false,
  };
}

// ─── optional breaking post (SPEC §10.3) ─────────────────────────────────────

/** How long a claimed breaking alert stays postable by the bot. */
export const BOT_BREAKING_FRESH_MIN = 120;
const BREAKING_KEY = 'wa_bot_breaking';

export interface BotBreakingStory {
  id: string;
  title: string;
  sourceCount: number;
  alertedAt: string;
  /** The WhatsApp message: the share button's text under a "Breaking" line. */
  text: string;
}

interface BotBreakingPost {
  /** IST date of the post. */
  date: string;
  storyId: string;
  at: string;
}

/**
 * The breaking story the bot may post now (`GET /api/bot/breaking`): the newest alert the
 * rank job claimed in the last 2 hours that the bot hasn't posted (in a digest either),
 * unless it already posted one today (IST). The claim already enforces the rule:
 * hot_display ≥ BREAKING_THRESHOLD, ≥ 6 outlets, ≤ 12 h old, no quiet hours.
 * Only cached text: no LLM call happens for the bot.
 */
export async function botBreakingStory(now: Date = new Date()): Promise<BotBreakingStory | null> {
  const last = await readValue<BotBreakingPost>(BREAKING_KEY);
  if (last?.date === istDateString(now)) return null;
  const since = new Date(now.getTime() - BOT_BREAKING_FRESH_MIN * 60_000);
  const { rows } = await getDb().execute<{ id: string; alerted_ms: number }>(sql`
    select c.id::text as id, (extract(epoch from c.breaking_alerted_at) * 1000)::float8 as alerted_ms
    from clusters c
    where c.breaking_alerted_at > ${since} and c.breaking_alerted_at <= ${now}
      and not exists (select 1 from shares s where s.cluster_id = c.id and s.channel = 'bot')
    order by c.breaking_alerted_at desc
    limit 1`);
  const row = rows[0];
  if (!row) return null;
  const [card] = await cardsById([row.id]);
  if (!card) return null;
  const env = getEnv();
  const text = [
    '🚨 *Breaking*',
    storyShareText({
      headline: card.title,
      hook: card.share.hook,
      bullets: card.share.bullets,
      link: shareLink(card, env.SHARE_LINK_TARGET, env.SITE_URL),
      sourceCount: card.sourceCount,
    }),
  ].join('\n');
  return {
    id: card.id,
    title: card.title,
    sourceCount: card.sourceCount,
    alertedAt: new Date(Number(row.alerted_ms)).toISOString(),
    text,
  };
}

/**
 * `POST /api/bot/breaking {storyId}`: the bot posted it. Counts as a share by the bot ("Shared
 * by" shows it, and it is never offered again) and uses up today's one breaking post.
 */
export async function recordBotBreakingPost(
  storyId: string,
  now: Date = new Date(),
): Promise<{ alreadyPosted: boolean }> {
  return getDb().transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: string; posted: number }>(sql`
      select c.id::text as id,
             (select count(*)::int from shares s where s.cluster_id = c.id and s.channel = 'bot') as posted
      from clusters c where c.id = ${storyId}::uuid`);
    const row = rows[0];
    if (!row) throw new NotFoundError('Story not found');
    if (row.posted > 0) return { alreadyPosted: true };
    await tx.insert(shares).values({
      clusterId: storyId,
      deviceId: null,
      nickname: null,
      channel: 'bot',
      sharedAt: now,
    });
    const value: BotBreakingPost = { date: istDateString(now), storyId, at: now.toISOString() };
    await tx
      .insert(settings)
      .values({ key: BREAKING_KEY, value, updatedAt: now })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now } });
    return { alreadyPosted: false };
  });
}
