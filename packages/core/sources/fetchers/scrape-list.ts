import * as cheerio from 'cheerio';
import { httpGet } from '../../util/http';
import { isAllowedByRobots } from '../../util/robots';
import type { FetchedItem, Fetcher } from '../types';
import { cleanTitle, isWithinAge, makeExcerpt, parseHumanDate } from './common';

/**
 * Listing-page scraper for official AI-lab news pages without RSS (Anthropic, Meta AI).
 * Deliberately generic, because these sites use hashed CSS class names:
 *  - an item is a link whose path matches `config.linkPattern`;
 *  - its title is a heading inside the link (else `aria-label` minus a prefix, else link text);
 *  - its date is the nearest <time> or "Mon D, YYYY" text in the closest ancestor that
 *    doesn't also contain links to other items.
 * Brittle by nature: 0 items is reported as a failure so admin shows it red.
 */

export interface ListingConfig {
  linkPattern: string;
  ariaLabelPrefix?: string;
}

export interface ListingItem {
  url: string;
  title: string;
  description: string | null;
  date: Date | null;
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6';

type DomLike = { type?: string; data?: string; children?: DomLike[] };

/**
 * Text of the given nodes with a space between text nodes. cheerio's `.text()` glues
 * siblings together ("Oct 26, 2026Anthropic files…"), which defeats `\b` in date regexes.
 */
export function spacedText(nodes: readonly unknown[]): string {
  const out: string[] = [];
  const walk = (n: DomLike) => {
    if (n.type === 'text') {
      if (n.data?.trim()) out.push(n.data.trim());
    } else if (n.type === 'tag' || n.type === 'root') {
      n.children?.forEach(walk); // skips <script>/<style>/comments
    }
  };
  for (const n of nodes) walk(n as DomLike);
  return out.join(' ').replace(/\s+/g, ' ');
}

const CALL_TO_ACTION =
  /^(read|learn|see|view|continue|explore|discover|watch|listen|find out|get started|go to|click|more|featured)\b/i;

/**
 * Plain link text is the weakest title signal: accept it only when it reads like a
 * headline (≥3 words), so nav/category links ("Announcements") and "Learn more" don't
 * become items.
 */
export function looksLikeHeadline(text: string): boolean {
  const words = text.split(' ').filter(Boolean).length;
  return (
    words >= 3 &&
    words <= 30 &&
    text.length >= 15 &&
    text.length <= 220 &&
    !CALL_TO_ACTION.test(text)
  );
}

function resolveHref(href: string | undefined, base: string): URL | undefined {
  if (!href || href.startsWith('#') || href.startsWith('mailto:')) return undefined;
  try {
    return new URL(href, base);
  } catch {
    return undefined;
  }
}

export function parseListingPage(html: string, pageUrl: string, cfg: ListingConfig): ListingItem[] {
  const $ = cheerio.load(html);
  const pattern = new RegExp(cfg.linkPattern);
  const pageHost = new URL(pageUrl).host;

  const itemUrlOf = (href: string | undefined): string | undefined => {
    const u = resolveHref(href, pageUrl);
    if (!u || u.host !== pageHost || !pattern.test(u.pathname)) return undefined;
    u.hash = '';
    u.search = '';
    return u.toString().replace(/\/$/, '');
  };

  type Entry = {
    headings: string[];
    arias: string[];
    texts: string[];
    description: string | null;
    date: Date | null;
    anchors: ReturnType<typeof $>[];
  };
  const byUrl = new Map<string, Entry>();

  // Pass 1: collect title candidates and descriptions for every matching link.
  $('a[href]').each((_, el) => {
    const a = $(el);
    const url = itemUrlOf(a.attr('href'));
    if (!url) return;
    const entry = byUrl.get(url) ?? {
      headings: [],
      arias: [],
      texts: [],
      description: null,
      date: null,
      anchors: [],
    };
    entry.anchors.push(a);
    const heading = spacedText(a.find(HEADINGS).first().toArray());
    if (heading) entry.headings.push(heading);
    const aria = a.attr('aria-label')?.trim();
    if (aria && cfg.ariaLabelPrefix && aria.startsWith(cfg.ariaLabelPrefix)) {
      entry.arias.push(aria.slice(cfg.ariaLabelPrefix.length).trim());
    }
    if (!heading) {
      const text = spacedText(a.toArray());
      if (looksLikeHeadline(text)) entry.texts.push(text);
    }
    if (!entry.description) {
      const p = spacedText(a.find('p').first().toArray());
      if (p) entry.description = p;
    }
    byUrl.set(url, entry);
  });

  // Real items have a title; category/tag links (e.g. /news/announcements) don't.
  const titleOf = (e: Entry) =>
    e.headings.find((t) => t.length >= 8) ?? e.arias.find((t) => t.length >= 8) ?? e.texts[0];
  const realItems = new Set([...byUrl].filter(([, e]) => titleOf(e)).map(([url]) => url));

  // Pass 2: nearest date, climbing ancestors until a container holds another real item.
  for (const url of realItems) {
    const entry = byUrl.get(url)!;
    for (const a of entry.anchors) {
      const own = a.find('time[datetime]').attr('datetime');
      if (own) {
        entry.date = new Date(own);
        break;
      }
      let node = a.parent();
      for (let depth = 0; !entry.date && depth < 6 && node.length > 0; depth++) {
        const others = node.find('a[href]').filter((__, other) => {
          const u = itemUrlOf($(other).attr('href'));
          return !!u && u !== url && realItems.has(u);
        }).length;
        if (others > 0) break; // container spans several items: its dates aren't ours
        const time = node.find('time[datetime]').first().attr('datetime');
        entry.date = time ? new Date(time) : parseHumanDate(spacedText(node.toArray()));
        node = node.parent();
      }
      if (entry.date) break;
    }
  }

  const items: ListingItem[] = [];
  for (const url of realItems) {
    const e = byUrl.get(url)!;
    items.push({
      url,
      title: titleOf(e)!,
      description: e.description,
      date: e.date && Number.isFinite(e.date.getTime()) ? e.date : null,
    });
  }
  return items;
}

export const fetchScrapeList: Fetcher = async ({ source, now }) => {
  const linkPattern =
    typeof source.config.linkPattern === 'string' ? source.config.linkPattern : '';
  if (!linkPattern) throw new Error(`scrape_list source ${source.slug} has no config.linkPattern`);
  if (!(await isAllowedByRobots(source.url))) {
    return { items: [], skipped: 'robots.txt disallows this page' };
  }
  const res = await httpGet(source.url, { accept: 'text/html' });
  const parsed = parseListingPage(res.body, res.url, {
    linkPattern,
    ariaLabelPrefix:
      typeof source.config.ariaLabelPrefix === 'string' ? source.config.ariaLabelPrefix : undefined,
  });
  if (parsed.length === 0) {
    // Brittle scraper: surface as a failure so admin shows the source red.
    throw new Error('Listing parser found 0 items (page layout probably changed)');
  }
  const maxAgeHours =
    typeof source.config.maxAgeHours === 'number' ? source.config.maxAgeHours : 14 * 24;
  const allowUndated = source.config.allowUndated === true;
  const items: FetchedItem[] = parsed
    .filter((p) => (p.date ? isWithinAge(p.date, now, maxAgeHours) : allowUndated))
    .map((p) => ({
      url: p.url,
      title: cleanTitle(p.title),
      excerpt: makeExcerpt(p.description),
      publishedAt: p.date && p.date.getTime() <= now.getTime() + 3_600_000 ? p.date : now,
    }));
  const undated = parsed.filter((p) => !p.date).length;
  return {
    items,
    warnings: undated > 0 && !allowUndated ? [`${undated} undated items ignored`] : [],
  };
};
