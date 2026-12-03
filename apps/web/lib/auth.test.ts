import { resetEnvCache } from '@techpulse/core/env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_COOKIE,
  adminCookieHeader,
  caller,
  createAdminSession,
  isAdminSession,
  isAdminToken,
  requireAdmin,
} from './auth';

// Synthetic test tokens (≥ 32 characters, as env.ts requires).
const ADMIN = 'admin-token-for-tests-0123456789abcdef';
const BOT = 'bot-token-for-tests-0123456789abcdef00';

const req = (headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/admin/status', { headers });

beforeEach(() => {
  vi.stubEnv('ADMIN_TOKEN', ADMIN);
  vi.stubEnv('BOT_TOKEN', BOT);
  vi.stubEnv('SITE_URL', 'https://techpulse.test');
  resetEnvCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe('admin session cookie', () => {
  it('round-trips and expires after 7 days', () => {
    const now = Date.parse('2026-12-03T06:00:00Z');
    const { value, maxAge } = createAdminSession(now);
    expect(maxAge).toBe(7 * 86_400);
    expect(isAdminSession(value, now + 1000)).toBe(true);
    expect(isAdminSession(value, now + 7 * 86_400_000 + 1)).toBe(false);
  });

  it('rejects tampered values, and every session ends when the token rotates', () => {
    const { value } = createAdminSession();
    const [exp, sig] = value.split('.');
    expect(isAdminSession(`${Number(exp) + 86_400_000}.${sig}`)).toBe(false);
    expect(isAdminSession(`${exp}.x${sig}`)).toBe(false);
    expect(isAdminSession('garbage')).toBe(false);
    expect(isAdminSession(undefined)).toBe(false);

    vi.stubEnv('ADMIN_TOKEN', 'a-brand-new-admin-token-0123456789abcdef');
    resetEnvCache();
    expect(isAdminSession(value)).toBe(false);
  });

  it('is httpOnly, SameSite=Strict and Secure on https', () => {
    const header = adminCookieHeader('v', 60);
    expect(header).toBe(`${ADMIN_COOKIE}=v; Path=/; Max-Age=60; HttpOnly; SameSite=Strict; Secure`);
  });
});

describe('caller', () => {
  it('knows the admin by token or session cookie, and the bot by its token', () => {
    expect(caller(req({ authorization: `Bearer ${ADMIN}` }))).toBe('admin');
    expect(caller(req({ authorization: `Bearer ${BOT}` }))).toBe('bot');
    const { value } = createAdminSession();
    expect(caller(req({ cookie: `tp_device=x; ${ADMIN_COOKIE}=${value}` }))).toBe('admin');
  });

  it('refuses wrong or missing credentials', () => {
    expect(caller(req({ authorization: 'Bearer nope' }))).toBeNull();
    // A wrong bearer token isn't rescued by a valid cookie.
    const { value } = createAdminSession();
    expect(
      caller(req({ authorization: 'Bearer nope', cookie: `${ADMIN_COOKIE}=${value}` })),
    ).toBeNull();
    expect(caller(req())).toBeNull();
    expect(() => requireAdmin(req({ authorization: `Bearer ${BOT}` }))).toThrow(/token/);
    expect(isAdminToken(ADMIN.slice(0, -1))).toBe(false);
  });

  it('treats admin as unconfigured without ADMIN_TOKEN', () => {
    vi.stubEnv('ADMIN_TOKEN', '');
    resetEnvCache();
    expect(isAdminToken('')).toBe(false);
    expect(() => createAdminSession()).toThrow(/not configured/);
  });
});
