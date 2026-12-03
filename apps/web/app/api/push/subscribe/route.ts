import { enforceRateLimit } from '@techpulse/core/group';
import {
  deletePushSubscription,
  pushConfigured,
  pushPrefsSchema,
  pushSubscriptionSchema,
  savePushSubscription,
} from '@techpulse/core/push';
import { AppError } from '@techpulse/core/util';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { caller } from '@/lib/auth';
import { readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const SubscribeBody = z.object({
  subscription: pushSubscriptionSchema,
  prefs: pushPrefsSchema.default({ digest: true, breaking: false, categories: [] }),
});
const UnsubscribeBody = z.object({ endpoint: z.url().max(1000) });

/**
 * POST /api/push/subscribe {subscription, prefs} → 201 (SPEC §8.4, §11.6): saves this
 * device's push subscription and what it wants (digest, breaking, categories). The admin's
 * device also gets operational alerts (the WhatsApp bot logging out).
 */
export async function POST(req: Request) {
  return handle('push.subscribe', async () => {
    if (!pushConfigured()) {
      throw new AppError('push_unavailable', 'Notifications aren’t set up on this server.', 503);
    }
    const body = await readJson(req, SubscribeBody);
    const who = requester(req);
    await enforceRateLimit('push', who);
    await savePushSubscription({
      subscription: body.subscription,
      prefs: body.prefs,
      deviceId: who.deviceId,
      isAdmin: caller(req) === 'admin',
    });
    return Response.json(
      { prefs: body.prefs },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  });
}

/** DELETE /api/push/subscribe {endpoint} → 200 {removed}. */
export async function DELETE(req: Request) {
  return handle('push.unsubscribe', async () => {
    const body = await readJson(req, UnsubscribeBody);
    await enforceRateLimit('push', requester(req));
    const removed = await deletePushSubscription(body.endpoint);
    return Response.json({ removed }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
