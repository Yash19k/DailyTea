import { Readability } from '@mozilla/readability';
import { JSDOM, VirtualConsole } from 'jsdom';
import type { ContentStatus } from '../shared/domain';
import { truncateChars } from '../shared/format';
import { errorSummary } from '../util/errors';
import { httpGet, HttpError } from '../util/http';
import { isAllowedByRobots } from '../util/robots';

/**
 * Article text extraction (SPEC §5.2), internal use only: the text feeds embeddings and
 * summaries and is never served. Respects robots.txt, never goes through Google News,
 * Bluesky or HN pages, caps text at ~20k chars, and marks short or gated pages
 * `paywalled` so summaries fall back to title + excerpt.
 */

export const MIN_ARTICLE_CHARS = 600;
export const MAX_ARTICLE_CHARS = 20_000;
/** Below this, Readability's best effort is page chrome ("Menu"), not a teaser. */
const MIN_READABLE_CHARS = 140;
const MAX_HTML_BYTES = 3 * 1024 * 1024;

/** Hosts whose pages are never extracted (aggregators/social; use the publisher URL). */
const NO_EXTRACT_HOST =
  /(^|\.)(news\.google\.com|google\.com|bsky\.app|news\.ycombinator\.com|x\.com|twitter\.com|reddit\.com|linkedin\.com|youtube\.com|youtu\.be|facebook\.com|instagram\.com)$/i;

const PAYWALL_MARKERS = [
  /subscribe (now )?to (continue|keep) reading/i,
  /to continue reading,? (please )?(subscribe|sign in|log in|register)/i,
  /this (article|story|content) is (only )?(available|for) (to )?(subscribers|members|premium)/i,
  /already (a|an) (subscriber|member)\?/i,
  /subscriber[- ]only (article|story|content)/i,
  /unlock (this|the full) (article|story)/i,
  /become a (paid )?(subscriber|member) to (read|continue)/i,
];

export interface ExtractResult {
  status: Exclude<ContentStatus, 'pending'>;
  /** Normalized article text (≤ MAX_ARTICLE_CHARS); null when nothing usable. */
  text: string | null;
  /** Readability's excerpt/description, ≤300 chars. */
  excerpt: string | null;
  imageUrl: string | null;
  lang: string | null;
  reason?: string;
}

const result = (
  status: ExtractResult['status'],
  reason?: string,
  extra: Partial<ExtractResult> = {},
): ExtractResult => ({
  status,
  text: null,
  excerpt: null,
  imageUrl: null,
  lang: null,
  reason,
  ...extra,
});

export function isExtractableUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !NO_EXTRACT_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

function normalizeText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0\u200b]+/g, ' ') // incl. NBSP and zero-width space
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isGatedByJsonLd(doc: Document): boolean {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    if (/"isAccessibleForFree"\s*:\s*"?false"?/i.test(script.textContent ?? '')) return true;
  }
  return false;
}

function absoluteHttps(value: string | null | undefined, base: string): string | null {
  if (!value) return null;
  try {
    const u = new URL(value, base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Pure part: HTML → text/status. Exported for tests. */
export function extractFromHtml(html: string, url: string): ExtractResult {
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  try {
    const doc = dom.window.document;
    const lang = doc.documentElement.getAttribute('lang')?.trim().slice(0, 2).toLowerCase() || null;
    const imageUrl = absoluteHttps(
      doc
        .querySelector('meta[property="og:image"], meta[name="twitter:image"]')
        ?.getAttribute('content'),
      url,
    );
    const gated = isGatedByJsonLd(doc);
    const article = new Readability(doc, { charThreshold: 300 }).parse();
    const full = normalizeText(article?.textContent);
    const text = full ? truncateChars(full, MAX_ARTICLE_CHARS) : null;
    const excerptRaw = normalizeText(article?.excerpt);
    const excerpt = excerptRaw ? truncateChars(excerptRaw, 300) : null;
    const tail = full.slice(-2_000);
    const marker = PAYWALL_MARKERS.find((re) => re.test(tail));
    if (!text || (full.length < MIN_READABLE_CHARS && !gated && !marker)) {
      return result('failed', 'no readable content', { imageUrl, lang });
    }
    if (gated || marker || full.length < MIN_ARTICLE_CHARS) {
      const reason = gated
        ? 'isAccessibleForFree=false'
        : marker
          ? 'paywall marker'
          : `only ${full.length} chars`;
      return { status: 'paywalled', text, excerpt, imageUrl, lang, reason };
    }
    return { status: 'ok', text, excerpt, imageUrl, lang };
  } finally {
    dom.window.close();
  }
}

/** Fetches and extracts one article. Never throws. */
export async function extractArticle(url: string): Promise<ExtractResult> {
  if (!isExtractableUrl(url)) return result('blocked', 'aggregator/social host: never extracted');
  try {
    if (!(await isAllowedByRobots(url))) return result('blocked', 'robots.txt disallows');
    const res = await httpGet(url, {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      maxBytes: MAX_HTML_BYTES,
      timeoutMs: 15_000,
      retries: 1,
    });
    const type = res.headers.get('content-type') ?? '';
    if (type && !/html|xml/i.test(type))
      return result('failed', `not HTML (${type.split(';')[0]})`);
    if (!isExtractableUrl(res.url))
      return result('blocked', `redirected to ${new URL(res.url).hostname}`);
    return extractFromHtml(res.body, res.url);
  } catch (err) {
    if (err instanceof HttpError && err.httpStatus !== null) {
      if (err.httpStatus === 402) return result('paywalled', 'HTTP 402');
      if ([401, 403, 405, 406, 429, 451].includes(err.httpStatus)) {
        return result('blocked', `HTTP ${err.httpStatus}`); // bot filtering
      }
    }
    return result('failed', errorSummary(err, 200));
  }
}
