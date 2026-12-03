/**
 * Group identity without login (SPEC §11.2): a random device id plus an optional nickname,
 * kept in localStorage and cookies and sent as headers. The server trusts them (it's a
 * friends' group) but validates the shape and rate-limits by them. Client-safe.
 */

export const DEVICE_HEADER = 'x-device-id';
/** URI-encoded: header values must be Latin-1, nicknames may not be. */
export const NICKNAME_HEADER = 'x-nickname';
export const DEVICE_COOKIE = 'tp_device';
export const NICKNAME_COOKIE = 'tp_nick';

export const NICKNAME_MAX = 24;

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const isDeviceId = (value: unknown): value is string =>
  typeof value === 'string' && DEVICE_ID.test(value);

/**
 * A display-safe nickname, or null: control and bidi-override characters removed (they
 * could disguise a name), whitespace collapsed, at most 24 characters. Emoji stay.
 */
export function normalizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .normalize('NFC')
    .replace(/[\p{Cc}\u{200B}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}\u{FEFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  return Array.from(clean).slice(0, NICKNAME_MAX).join('').trim();
}

/** RFC 4122 v4 id from 16 random bytes (crypto.randomUUID needs a secure context). */
export function uuidFromBytes(bytes: Uint8Array): string {
  const b = Array.from(bytes.slice(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
