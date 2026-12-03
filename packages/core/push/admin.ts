import { pushToSubscribers, type PushPayload, type PushResult } from './send';

/** Operational alerts (the WhatsApp bot logging out) go to the admin's devices only. */
export function pushAdmins(payload: PushPayload): Promise<PushResult> {
  return pushToSubscribers((_prefs, sub) => sub.isAdmin, payload);
}
