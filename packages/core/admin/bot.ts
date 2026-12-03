import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { settings } from '../db/schema';
import { getEnv } from '../env';
import { pushAdmins } from '../push/admin';
import { BOT_STATES, type BotReport, type BotStatus, type BotStatusView } from '../shared/admin';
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
