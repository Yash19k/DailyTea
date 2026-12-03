import {
  DEVICE_COOKIE,
  DEVICE_HEADER,
  isDeviceId,
  NICKNAME_COOKIE,
  NICKNAME_HEADER,
  normalizeNickname,
  uuidFromBytes,
} from '@techpulse/core/shared';

/**
 * This browser's identity (SPEC §11.2): a random device id and an optional nickname, kept
 * in localStorage and mirrored to cookies, sent with API calls as headers. No login.
 * Browser only: call from event handlers and effects.
 */

const DEVICE_KEY = 'techpulse.device';
const NICKNAME_KEY = 'techpulse.nickname';
/** "Skip" in the nickname sheet: share anonymously and don't ask again on this device. */
const NICKNAME_SKIPPED_KEY = 'techpulse.nickname-skipped';
const MAX_AGE_SEC = 400 * 24 * 3600; // browsers cap cookie lifetimes at 400 days

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked (some private modes): the cookie still carries it.
  }
}

function cookie(name: string): string | null {
  for (const part of document.cookie.split('; ')) {
    if (!part.startsWith(`${name}=`)) continue;
    try {
      return decodeURIComponent(part.slice(name.length + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function setCookie(name: string, value: string | null): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie =
    value === null
      ? `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${MAX_AGE_SEC}; SameSite=Lax${secure}`;
}

function newDeviceId(): string {
  // randomUUID needs a secure context (https or localhost): a phone testing over the LAN
  // has neither, so fall back to getRandomValues.
  if (window.isSecureContext && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return uuidFromBytes(crypto.getRandomValues(new Uint8Array(16)));
}

let deviceId: string | null = null;

export function getDeviceId(): string {
  if (deviceId) return deviceId;
  const local = stored(DEVICE_KEY);
  const fromCookie = cookie(DEVICE_COOKIE);
  const id = isDeviceId(local) ? local : isDeviceId(fromCookie) ? fromCookie : newDeviceId();
  if (local !== id) store(DEVICE_KEY, id);
  if (fromCookie !== id) setCookie(DEVICE_COOKIE, id);
  deviceId = id;
  return id;
}

export function getNickname(): string | null {
  return normalizeNickname(stored(NICKNAME_KEY) ?? cookie(NICKNAME_COOKIE));
}

/** Saves (or, when blank, clears) the nickname; returns what was kept. */
export function saveNickname(raw: string): string | null {
  const name = normalizeNickname(raw);
  store(NICKNAME_KEY, name);
  setCookie(NICKNAME_COOKIE, name);
  if (name) store(NICKNAME_SKIPPED_KEY, null);
  return name;
}

export function nicknameSkipped(): boolean {
  return stored(NICKNAME_SKIPPED_KEY) === '1';
}

export function skipNickname(): void {
  store(NICKNAME_SKIPPED_KEY, '1');
}

/** Headers for API calls (the nickname is URI-encoded: header values must be Latin-1). */
export function identityHeaders(): Record<string, string> {
  const headers: Record<string, string> = { [DEVICE_HEADER]: getDeviceId() };
  const nickname = getNickname();
  if (nickname) headers[NICKNAME_HEADER] = encodeURIComponent(nickname);
  return headers;
}
