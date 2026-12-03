/*
 * TechPulse service worker (SPEC §11.6): web push notifications, and an offline copy of
 * the last loaded feed. Plain JavaScript, served as-is from /sw.js (no build step).
 * Bump VERSION to drop the old caches.
 */
const VERSION = 'v1';
const STATIC_CACHE = `tp-static-${VERSION}`;
const FEED_CACHE = `tp-feed-${VERSION}`;
const MAX_STATIC = 150;
const MAX_FEED = 40;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('tp-') && !k.endsWith(VERSION))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}

/** Hashed build files and icons never change: serve them from the cache. */
async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    void trim(STATIC_CACHE, MAX_STATIC);
  }
  return response;
}

const OFFLINE_HTML = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · TechPulse</title>
<body style="margin:0;padding:2rem;background:#0a0a0b;color:#ededef;font:16px system-ui,sans-serif">
<h1 style="font-size:1.25rem">You’re offline</h1>
<p style="color:#a0a0ab">Open TechPulse once while online and the latest feed stays readable here.</p>
<p><a href="/" style="color:#ff8a33">Try again</a></p></body></html>`;

async function offlinePage() {
  const cache = await caches.open(FEED_CACHE);
  return (
    (await cache.match('/')) ??
    new Response(OFFLINE_HTML, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  );
}

/** The feed: always fresh when online; the last copy when not. */
async function networkFirst(request, key) {
  const cache = await caches.open(FEED_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(key, response.clone());
      void trim(FEED_CACHE, MAX_FEED);
    }
    return response;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    if (request.mode === 'navigate') return offlinePage();
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(request));
  } else if (request.mode === 'navigate' && url.pathname === '/') {
    // Whatever feed view was loaded last is the one kept for offline.
    event.respondWith(networkFirst(request, '/'));
  } else if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => offlinePage()));
  } else if (url.pathname === '/api/feed' || url.pathname === '/api/top5') {
    event.respondWith(networkFirst(request, request));
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: data.url || '/' },
  };
  if (data.tag) {
    options.tag = data.tag;
    options.renotify = true;
  }
  event.waitUntil(self.registration.showNotification(data.title || 'TechPulse', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let target = new URL('/', self.location.origin);
  try {
    const url = new URL(event.notification.data?.url || '/', self.location.origin);
    if (url.origin === self.location.origin) target = url; // never open other sites
  } catch {
    // keep the home page
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const same = windows.find((w) => w.url === target.href);
      if (same) return same.focus();
      const open = windows.find((w) => 'navigate' in w);
      if (open) {
        await open.navigate(target.href);
        return open.focus();
      }
      return self.clients.openWindow(target.href);
    })(),
  );
});
