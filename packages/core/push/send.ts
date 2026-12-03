import { eq, sql } from 'drizzle-orm';
import { sendNotification } from 'web-push';
import { getDb } from '../db/client';
import { pushSubscriptions } from '../db/schema';
import { getEnv } from '../env';
import { DEFAULT_PUSH_PREFS, type PushPrefs } from '../shared/domain';
import { mapLimit } from '../util/concurrency';
import { getLogger } from '../util/logger';

/**
 * Web Push delivery (SPEC §11.6). Payloads are small JSON objects the service worker
 * (public/sw.js) turns into notifications; `url` is opened on tap.
 */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  /** Replaces an earlier notification with the same tag. */
  tag?: string;
}

export interface PushResult {
  sent: number;
  removed: number;
  failed: number;
  skipped?: string;
}

/** Endpoints that answer like this are gone for good (unsubscribed, expired). */
const GONE = new Set([404, 410]);
/** Other failures in a row before a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

export function pushConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

type Subscription = typeof pushSubscriptions.$inferSelect;

/**
 * Sends `payload` to every subscription `wants` accepts. Dead endpoints (404/410) are
 * deleted at once, others after MAX_PUSH_FAILURES failures in a row.
 */
export async function pushToSubscribers(
  wants: (prefs: PushPrefs, sub: Subscription) => boolean,
  payload: PushPayload,
): Promise<PushResult> {
  const env = getEnv();
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { sent: 0, removed: 0, failed: 0, skipped: 'VAPID keys not configured' };
  }
  const db = getDb();
  const log = getLogger('push');
  const subs = (await db.select().from(pushSubscriptions)).filter((s) =>
    wants({ ...DEFAULT_PUSH_PREFS, ...s.prefs }, s),
  );
  const result: PushResult = { sent: 0, removed: 0, failed: 0 };
  const body = JSON.stringify(payload);

  await mapLimit(subs, 5, async (sub) => {
    try {
      await sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, {
        vapidDetails: {
          subject: env.VAPID_SUBJECT,
          publicKey: env.VAPID_PUBLIC_KEY!,
          privateKey: env.VAPID_PRIVATE_KEY!,
        },
        TTL: 6 * 3600,
        urgency: 'normal',
        timeout: 10_000,
      });
      result.sent++;
      await db
        .update(pushSubscriptions)
        .set({ lastSuccessAt: new Date(), failures: 0 })
        .where(eq(pushSubscriptions.id, sub.id));
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if ((status && GONE.has(status)) || sub.failures + 1 >= MAX_PUSH_FAILURES) {
        result.removed++;
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
      } else {
        result.failed++;
        await db
          .update(pushSubscriptions)
          .set({ failures: sql`${pushSubscriptions.failures} + 1` })
          .where(eq(pushSubscriptions.id, sub.id));
      }
      log.warn({ status, removed: Boolean(status && GONE.has(status)) }, 'push delivery failed');
    }
  });
  return result;
}
