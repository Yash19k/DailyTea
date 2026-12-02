import { httpRequest } from '../util/http';

/**
 * URL canonicalization (SPEC §5.1). `canonicalizeUrl` is pure and produces the identity
 * key stored in `articles.canonical_url` (always https). `resolveShortUrl` follows ≤3
 * redirects for known shorteners before canonicalizing.
 */

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'twclid',
  'ref',
  'ref_src',
  'ref_url',
  'ncid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'cmpid',
  'ocid',
  'sr_share',
  'soc_src',
  'soc_trk',
  'smid',
  'smtyp',
  'taid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
  'amp',
  'outputtype',
  'rss',
  'via',
]);
const TRACKING_PREFIXES = ['utm_', 'pk_', 'mtm_', 'hsa_', 'oly_', 'vero_', 'at_'];
const HOST_PREFIXES = ['www.', 'm.', 'amp.', 'mobile.'];

export const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'bitly.com',
  't.co',
  'tinyurl.com',
  'ow.ly',
  'buff.ly',
  'lnkd.in',
  'goo.gl',
  'dlvr.it',
  'trib.al',
  'ift.tt',
  'shorturl.at',
  'rebrand.ly',
  'cutt.ly',
  'is.gd',
  'tiny.cc',
  'fb.me',
  'wp.me',
  'aka.ms',
  'amzn.to',
]);

function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return TRACKING_PARAMS.has(n) || TRACKING_PREFIXES.some((p) => n.startsWith(p));
}

function normalizeHost(host: string): string {
  let h = host.toLowerCase().replace(/\.$/, '');
  for (let changed = true; changed;) {
    changed = false;
    for (const prefix of HOST_PREFIXES) {
      // keep at least "name.tld"
      if (h.startsWith(prefix) && h.slice(prefix.length).includes('.')) {
        h = h.slice(prefix.length);
        changed = true;
      }
    }
  }
  return h;
}

function normalizePath(path: string): string {
  let p = path.replace(/\/{2,}/g, '/');
  if (p.startsWith('/amp/')) p = p.slice(4);
  p = p.replace(/\/amp\/?$/i, '');
  p = p.replace(/\.amp(\.html)?$/i, '$1');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

const ARXIV_RE = /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i;
const HF_PAPER_RE = /^\/papers\/(\d{4}\.\d{4,5})$/;

/** Returns the canonical identity URL, or undefined for non-http(s)/unparseable input. */
export function canonicalizeUrl(input: string): string | undefined {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;

  let host = normalizeHost(url.hostname);
  let path = normalizePath(url.pathname);
  const params = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (!isTrackingParam(k)) params.append(k, v);
  }

  // Same paper on arXiv / HF Papers → one identity.
  const arxiv = host === 'arxiv.org' ? ARXIV_RE.exec(path) : null;
  const hfPaper = host === 'huggingface.co' ? HF_PAPER_RE.exec(path) : null;
  if (arxiv || hfPaper) {
    return `https://arxiv.org/abs/${(arxiv ?? hfPaper)![1]}`;
  }

  // GitHub owner/repo are case-insensitive; repo root links drop ".git".
  if (host === 'github.com') {
    const segs = path.split('/').filter(Boolean);
    if (segs.length >= 2) {
      segs[0] = segs[0]!.toLowerCase();
      segs[1] = segs[1]!.toLowerCase().replace(/\.git$/, '');
      path = `/${segs.join('/')}`;
    }
  }

  // YouTube: only the video id matters.
  if (host === 'youtu.be') {
    const id = path.slice(1);
    host = 'youtube.com';
    path = '/watch';
    params.forEach((_, k) => params.delete(k));
    if (id) params.set('v', id);
  } else if (host === 'youtube.com' && path === '/watch') {
    const v = params.get('v');
    for (const k of [...params.keys()]) if (k !== 'v') params.delete(k);
    if (v) params.set('v', v);
  }

  if (host === 'twitter.com') host = 'x.com';

  params.sort();
  const query = params.toString();
  // url.port is '' for the scheme's default port, so only explicit non-default ports survive.
  const port = url.port ? `:${url.port}` : '';
  return `https://${host}${port}${path === '/' ? '' : path}${query ? `?${query}` : ''}`;
}

export function isShortener(url: string): boolean {
  try {
    return SHORTENER_HOSTS.has(normalizeHost(new URL(url).hostname));
  } catch {
    return false;
  }
}

/** Follows at most `maxRedirects` hops for known shorteners; returns the last URL reached. */
export async function resolveShortUrl(url: string, maxRedirects = 3): Promise<string> {
  let current = url;
  for (let hop = 0; hop < maxRedirects && isShortener(current); hop++) {
    try {
      const res = await httpRequest(current, {
        method: 'HEAD',
        redirect: 'manual',
        retries: 1,
        timeoutMs: 6_000,
      });
      const location = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !location) break;
      current = new URL(location, current).toString();
    } catch {
      break;
    }
  }
  return current;
}

/** Shortener resolution + canonicalization. */
export async function canonicalize(
  url: string,
): Promise<{ url: string; canonical: string } | undefined> {
  const resolved = isShortener(url) ? await resolveShortUrl(url) : url;
  const canonical = canonicalizeUrl(resolved);
  return canonical ? { url: resolved, canonical } : undefined;
}

/**
 * Outlets that publish under more than one domain, so they count once as a source.
 * (Google News names the Economic Times' mobile domain as the publisher of some items.)
 */
const OUTLET_DOMAIN_ALIASES: Record<string, string> = {
  'economictimes.com': 'economictimes.indiatimes.com',
  'timesofindia.com': 'timesofindia.indiatimes.com',
};

/** Outlet domain used for "distinct sources" counting and favicons. */
export function outletDomain(url: string): string | undefined {
  try {
    const host = normalizeHost(new URL(url).hostname);
    return OUTLET_DOMAIN_ALIASES[host] ?? host;
  } catch {
    return undefined;
  }
}
