import { XMLParser } from 'fast-xml-parser';
import { outletDomain } from '../../pipeline/canonicalize';
import { httpGet } from '../../util/http';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, isWithinAge, sanitizeDate } from './common';
import { FEED_ACCEPT } from './rss';

/**
 * Google News RSS search (catch-all discovery). Titles are "Headline - Publisher";
 * `<source url>` names the real publisher. Links are Google redirect URLs: we try to
 * decode the publisher URL locally (old-format payloads embed it); modern payloads are
 * opaque IDs, so those items keep the Google link, are clustered by title only, and are
 * never text-extracted (SPEC §3.2).
 */

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  processEntities: true,
  htmlEntities: true,
});

interface RawItem {
  title?: string;
  link?: string;
  pubDate?: string;
  source?: string | { '#text'?: string; '@_url'?: string };
}

/** Old-style Google News article ids base64-encode the target URL; new ones don't. */
export function decodeGoogleNewsUrl(link: string): string | undefined {
  try {
    const u = new URL(link);
    if (!u.hostname.endsWith('news.google.com')) return undefined;
    const id = u.pathname.split('/').pop() ?? '';
    const bytes = Buffer.from(id.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'latin1',
    );
    const m = /https?:\/\/[\x21-\x7e]+/.exec(bytes);
    if (!m) return undefined;
    // The match stops at the first non-printable byte (protobuf framing after the URL).
    return new URL(m[0]).toString();
  } catch {
    return undefined;
  }
}

/**
 * "Headline - Publisher" → ["Headline", "Publisher"] (publisher must match <source>).
 * Pages whose own title already ends in the outlet ("… - GSMArena.com news - GSMArena.com")
 * lose that second suffix too.
 */
export function splitGoogleNewsTitle(
  title: string,
  publisher?: string,
): { headline: string; publisher?: string } {
  const idx = title.lastIndexOf(' - ');
  if (idx <= 0) return { headline: title, publisher };
  const tail = title.slice(idx + 3).trim();
  if (publisher && tail.toLowerCase() !== publisher.toLowerCase())
    return { headline: title, publisher };
  const name = publisher ?? tail;
  let headline = title.slice(0, idx).trim();
  const repeated = /\s[-|–—]\s([^-|–—]+)$/.exec(headline);
  if (repeated && repeated.index > 0 && repeated[1]!.toLowerCase().includes(name.toLowerCase())) {
    headline = headline.slice(0, repeated.index).trim();
  }
  return { headline, publisher: name };
}

export const fetchGoogleNews: Fetcher = async ({ source, now }) => {
  const res = await httpGet(source.url, {
    accept: FEED_ACCEPT,
    etag: source.etag,
    lastModified: source.lastModified,
  });
  if (res.notModified)
    return { items: [], notModified: true, etag: source.etag, lastModified: source.lastModified };

  const doc = parser.parse(res.body) as { rss?: { channel?: { item?: RawItem | RawItem[] } } };
  const raw = doc.rss?.channel?.item;
  const list: RawItem[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const maxAgeHours =
    typeof source.config.maxAgeHours === 'number' ? source.config.maxAgeHours : 36;

  const items: FetchedItem[] = [];
  for (const it of list) {
    if (!it.title || !it.link) continue;
    const src = typeof it.source === 'object' ? it.source : undefined;
    const publisherName = typeof it.source === 'string' ? it.source : src?.['#text'];
    const publisherUrl = src?.['@_url'];
    const { headline, publisher } = splitGoogleNewsTitle(String(it.title), publisherName);
    const publishedAt = sanitizeDate(it.pubDate, now);
    if (!isWithinAge(publishedAt, now, maxAgeHours)) continue;

    const decoded = decodeGoogleNewsUrl(it.link);
    items.push({
      url: decoded ?? it.link,
      title: cleanTitle(headline),
      excerpt: null,
      publishedAt,
      outlet: publisher ?? null,
      outletDomain: (publisherUrl && outletDomain(publisherUrl)) || null,
      // Never extract through Google; decoded publisher URLs may be extracted normally.
      noExtract: !decoded,
    });
  }
  return { items, etag: res.etag, lastModified: res.lastModified };
};
