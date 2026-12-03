import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { pushSubscriptions } from '../db/schema';
import { CATEGORIES } from '../shared/categories';
import { DEFAULT_PUSH_PREFS, type PushPrefs } from '../shared/domain';

/** What the browser's PushSubscription.toJSON() gives us, plus the device's choices. */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
});

export const pushPrefsSchema = z.object({
  digest: z.boolean().default(DEFAULT_PUSH_PREFS.digest),
  breaking: z.boolean().default(DEFAULT_PUSH_PREFS.breaking),
  /** Breaking news only from these categories; empty means all. */
  categories: z.array(z.enum(CATEGORIES)).max(CATEGORIES.length).default([]),
});

/** Creates or updates a subscription (one row per endpoint). */
export async function savePushSubscription(input: {
  subscription: z.infer<typeof pushSubscriptionSchema>;
  prefs: PushPrefs;
  deviceId: string | null;
  isAdmin?: boolean;
}): Promise<void> {
  const values = {
    endpoint: input.subscription.endpoint,
    keys: input.subscription.keys,
    prefs: input.prefs,
    deviceId: input.deviceId,
    failures: 0,
    ...(input.isAdmin ? { isAdmin: true } : {}),
  };
  await getDb()
    .insert(pushSubscriptions)
    .values(values)
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
}

export async function deletePushSubscription(endpoint: string): Promise<boolean> {
  const res = await getDb()
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint))
    .returning({ id: pushSubscriptions.id });
  return res.length > 0;
}

export async function getPushPrefs(endpoint: string): Promise<PushPrefs | null> {
  const [row] = await getDb()
    .select({ prefs: pushSubscriptions.prefs })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint));
  return row ? { ...DEFAULT_PUSH_PREFS, ...row.prefs } : null;
}
