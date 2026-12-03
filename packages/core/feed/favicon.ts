import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { httpRequest } from '../util/http';
import { getLogger } from '../util/logger';
import { ARTICLE_DOMAIN } from './cards';

/**
 * Outlet favicons, proxied so the browser only talks to us: one fetch per domain from
 * Google's favicon service (through util/http, honest User-Agent), kept in memory and
 * cached by the CDN. Only domains of outlets we have stored are fetched, so the route is
 * not an open proxy; everything else gets a generated letter tile.
 */

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const MAX_ICON_BYTES = 100_000;
/** Raster formats only: an upstream SVG could carry script when opened directly. */
const ICON_TYPES = new Set([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

const ICON_TTL_MS = 24 * 3_600_000;
const MAX_CACHED_ICONS = 500;
const KNOWN_TTL_MS = 10 * 60_000;
/** An unknown domain may trigger a reload of the outlet list at most this often. */
const KNOWN_RELOAD_MS = 60_000;
const KNOWN_LOOKBACK_DAYS = 30;

/** A lower-case hostname, or null for anything that isn't one (no ports, paths or IPs). */
export function normalizeFaviconDomain(input: string | null | undefined): string | null {
  const d = (input ?? '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  return DOMAIN_RE.test(d) ? d : null;
}

export interface FaviconImage {
  bytes: Uint8Array;
  contentType: string;
}

export async function fetchFavicon(domain: string): Promise<FaviconImage | null> {
  const url = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
  try {
    const res = await httpRequest(url, {
      binary: true,
      accept: 'image/*',
      timeoutMs: 5_000,
      retries: 1,
      maxBytes: MAX_ICON_BYTES,
    });
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
    // Unknown domains answer 404 with a generic globe: use our own tile instead.
    if (res.status !== 200 || !ICON_TYPES.has(contentType) || !res.bytes?.length) return null;
    return { bytes: res.bytes, contentType };
  } catch {
    return null;
  }
}

/** A deterministic letter tile for domains without a favicon. */
export function faviconFallbackSvg(domain: string): string {
  let hash = 0;
  for (const ch of domain) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const letter = (domain.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="7" fill="hsl(${hue} 45% 38%)"/>` +
    `<text x="16" y="22" font-family="system-ui,sans-serif" font-size="18" font-weight="600" ` +
    `text-anchor="middle" fill="#fff">${letter}</text></svg>`
  );
}

let known: { loadedAt: number; domains: Set<string> } | null = null;
let knownLoading: Promise<Set<string>> | null = null;

async function loadKnownDomains(): Promise<Set<string>> {
  const { rows } = await getDb().execute<{ domain: string | null }>(sql`
    select distinct ${ARTICLE_DOMAIN} as domain from articles a
    where a.fetched_at > now() - make_interval(days => ${KNOWN_LOOKBACK_DAYS})`);
  const domains = new Set<string>();
  for (const r of rows) {
    const d = normalizeFaviconDomain(r.domain);
    if (d) domains.add(d);
  }
  return domains;
}

/** Whether we stored an article from this outlet in the last 30 days (cached list). */
export async function isKnownOutletDomain(domain: string, now = Date.now()): Promise<boolean> {
  const age = known ? now - known.loadedAt : Infinity;
  const stale = age > KNOWN_TTL_MS || (!known?.domains.has(domain) && age > KNOWN_RELOAD_MS);
  if (stale) {
    knownLoading ??= loadKnownDomains().finally(() => (knownLoading = null));
    known = { loadedAt: now, domains: await knownLoading };
  }
  return known!.domains.has(domain);
}

const icons = new Map<string, { image: FaviconImage | null; at: number }>();

export type FaviconResponse =
  { kind: 'image'; bytes: Uint8Array; contentType: string } | { kind: 'fallback'; svg: string };

/**
 * The favicon for a domain: the outlet's icon when we know the outlet and Google has one,
 * otherwise a letter tile. Results (misses included) are cached in memory for a day.
 */
export async function getFavicon(domain: string, now = Date.now()): Promise<FaviconResponse> {
  const fallback = (): FaviconResponse => ({ kind: 'fallback', svg: faviconFallbackSvg(domain) });
  const hit = icons.get(domain);
  if (hit && now - hit.at < ICON_TTL_MS) {
    return hit.image ? { kind: 'image', ...hit.image } : fallback();
  }
  let image: FaviconImage | null = null;
  try {
    if (await isKnownOutletDomain(domain, now)) image = await fetchFavicon(domain);
  } catch (err) {
    getLogger('favicon').warn({ err, domain }, 'favicon lookup failed');
    return fallback(); // not cached: the database may be back next time
  }
  if (icons.size >= MAX_CACHED_ICONS) icons.delete(icons.keys().next().value!);
  icons.set(domain, { image, at: now });
  return image ? { kind: 'image', ...image } : fallback();
}

/** Test hook: forget cached icons and the outlet list. */
export function resetFaviconCache(): void {
  icons.clear();
  known = null;
}
