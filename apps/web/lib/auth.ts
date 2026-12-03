import { createHmac, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@techpulse/core/env';
import { UnauthorizedError } from '@techpulse/core/util';

/**
 * Server-only credentials (SPEC §8.4, §11.7):
 * - `Authorization: Bearer <BOT_TOKEN | ADMIN_TOKEN>` for the WhatsApp bot and scripts;
 * - the admin session cookie, set by /admin/login after checking ADMIN_TOKEN. It holds an
 *   expiry and an HMAC keyed by ADMIN_TOKEN, so rotating the token ends every session.
 */

export const ADMIN_COOKIE = 'tp_admin';
export const ADMIN_SESSION_DAYS = 7;
const DAY_MS = 86_400_000;

export type Caller = 'admin' | 'bot';

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function isAdminToken(token: string | null | undefined): boolean {
  const admin = getEnv().ADMIN_TOKEN;
  return Boolean(token && admin && safeEqual(token, admin));
}

function bearer(req: Request): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '');
  return match?.[1] ?? null;
}

const sign = (key: string, exp: number) =>
  createHmac('sha256', key).update(`techpulse-admin:${exp}`).digest('base64url');

/** A new session cookie value, valid for ADMIN_SESSION_DAYS. */
export function createAdminSession(now: number = Date.now()): { value: string; maxAge: number } {
  const key = getEnv().ADMIN_TOKEN;
  if (!key) throw new UnauthorizedError('Admin is not configured (ADMIN_TOKEN is unset).');
  const exp = now + ADMIN_SESSION_DAYS * DAY_MS;
  return { value: `${exp}.${sign(key, exp)}`, maxAge: ADMIN_SESSION_DAYS * 86_400 };
}

export function isAdminSession(
  value: string | null | undefined,
  now: number = Date.now(),
): boolean {
  const key = getEnv().ADMIN_TOKEN;
  if (!key || !value) return false;
  const dot = value.indexOf('.');
  const exp = Number(value.slice(0, dot));
  if (dot < 1 || !Number.isSafeInteger(exp) || exp <= now) return false;
  return safeEqual(value.slice(dot + 1), sign(key, exp));
}

function cookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** Who is calling with credentials: the admin (token or session) or the bot; else null. */
export function caller(req: Request): Caller | null {
  const env = getEnv();
  const token = bearer(req);
  if (token) {
    if (isAdminToken(token)) return 'admin';
    if (env.BOT_TOKEN && safeEqual(token, env.BOT_TOKEN)) return 'bot';
    return null;
  }
  return isAdminSession(cookie(req, ADMIN_COOKIE)) ? 'admin' : null;
}

export function requireCaller(req: Request, allowed: readonly Caller[] = ['admin', 'bot']): Caller {
  const who = caller(req);
  if (!who || !allowed.includes(who)) throw new UnauthorizedError('A valid token is required.');
  return who;
}

export const requireAdmin = (req: Request): void => {
  requireCaller(req, ['admin']);
};

/** Set-Cookie for the admin session (httpOnly, SameSite=Strict, Secure outside dev). */
export function adminCookieHeader(value: string, maxAge: number): string {
  const secure = getEnv().SITE_URL.startsWith('https://') ? '; Secure' : '';
  return `${ADMIN_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}
