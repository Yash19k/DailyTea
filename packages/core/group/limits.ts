import { consumeRateLimit } from '../util/rate-limit';

/**
 * Per-route daily limits (SPEC §8.4: summary 30, chat 20, react 120 per device per day).
 * The device key combines route + device id + IP, as the spec asks. A looser per-IP key
 * slows down anyone who clears their device id to get a fresh quota; it is generous because
 * a college network puts many friends behind one IP. The LLM caps stay the cost backstop.
 */
export const RATE_LIMITS = {
  summary: { perDevice: 30, perIp: 150 },
  chat: { perDevice: 20, perIp: 100 },
  react: { perDevice: 120, perIp: 600 },
  shared: { perDevice: 40, perIp: 200 },
  quiz: { perDevice: 40, perIp: 400 },
  push: { perDevice: 30, perIp: 150 },
  /** Admin login attempts (the token is 32+ random characters; this just stops hammering). */
  'admin-login': { perDevice: 10, perIp: 30 },
} as const;

export type LimitedRoute = keyof typeof RATE_LIMITS;

export interface Requester {
  deviceId: string | null;
  nickname: string | null;
  ip: string | null;
}

export async function enforceRateLimit(
  route: LimitedRoute,
  who: Pick<Requester, 'deviceId' | 'ip'>,
  now: Date = new Date(),
): Promise<void> {
  const policy = RATE_LIMITS[route];
  const ip = who.ip ?? 'unknown';
  await consumeRateLimit(
    `${route}:d:${who.deviceId ?? 'anon'}:${ip}`,
    { limit: policy.perDevice, window: 'ist-day' },
    now,
  );
  await consumeRateLimit(`${route}:ip:${ip}`, { limit: policy.perIp, window: 'ist-day' }, now);
}
