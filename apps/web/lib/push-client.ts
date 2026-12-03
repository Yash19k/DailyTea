import { DEFAULT_PUSH_PREFS, type PushPrefs } from '@techpulse/core/shared';
import { postJson } from './client-api';
import { identityHeaders } from './device';

/**
 * Web push in the browser (SPEC §11.6): service worker registration, subscribe /
 * unsubscribe and this device's notification choices. Browser only.
 */

const PREFS_KEY = 'techpulse.push-prefs';

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** iPhone/iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(): boolean {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

/** Opened from the home screen (iOS only allows web push there). */
export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64url}${'='.repeat((4 - (base64url.length % 4)) % 4)}`
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function storedPrefs(): PushPrefs {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(PREFS_KEY) ?? 'null',
    ) as Partial<PushPrefs> | null;
    return { ...DEFAULT_PUSH_PREFS, ...(parsed ?? {}) };
  } catch {
    return { ...DEFAULT_PUSH_PREFS };
  }
}

function storePrefs(prefs: PushPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage blocked: the server still has them.
  }
}

/** Asks for permission (inside a tap), subscribes and saves the choices on the server. */
export async function enablePush(vapidPublicKey: string, prefs: PushPrefs): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this site: allow them in the browser’s site settings.'
        : 'Notifications weren’t allowed.',
    );
  }
  const reg = await registerServiceWorker();
  await navigator.serviceWorker.ready;
  const subscription =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(vapidPublicKey),
    }));
  await postJson('/api/push/subscribe', { subscription: subscription.toJSON(), prefs });
  storePrefs(prefs);
}

/** Saves new choices for the existing subscription. */
export async function updatePushPrefs(prefs: PushPrefs): Promise<void> {
  const subscription = await currentSubscription();
  storePrefs(prefs);
  if (subscription)
    await postJson('/api/push/subscribe', { subscription: subscription.toJSON(), prefs });
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', ...identityHeaders() },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  }).catch(() => undefined);
  await subscription.unsubscribe();
}
