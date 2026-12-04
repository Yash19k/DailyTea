import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client';
import { restatesHeadline } from '../pipeline/lexical';
import {
  CARD_MAX_OUTLETS,
  EXCERPT_MAX_WORDS,
  isCategory,
  plainText,
  reactionCounts,
  truncateWords,
  type OutletRef,
  type StoryCardData,
  type StoryShare,
} from '../shared';

/**
 * The one query behind every story card (feed, Top 5, related stories): cluster fields, the
 * representative article (link to the original, outlet, excerpt) and up to four outlets for
 * the favicon stack. Callers pass `where` / `order` over the `clusters c` alias.
 * `articles.content_text` is never selected (SPEC §8.3).
 */

/**
 * When a story broke: its earliest publish time, clamped to [first seen − 6 h, first seen]
 * (an old article resurfacing today is news from today; a future-dated one is not).
 * Millisecond precision, so "new" cursors round-trip through JS dates exactly.
 */
export const STORY_AT = sql`date_trunc('milliseconds', least(greatest(
  coalesce(c.earliest_published_at, c.first_seen_at), c.first_seen_at - interval '6 hours'),
  c.first_seen_at))`;

/** An article's outlet hostname, falling back to the host of its URL. */
export const ARTICLE_DOMAIN = sql`coalesce(a.outlet_domain,
  regexp_replace(lower(substring(a.url from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/:?#]+)')), '^www\\.', ''))`;

/**
 * A picture for the card: the feed's or page's own thumbnail (SPEC §8.3), https only (no
 * mixed content), and not an SVG, GIF or a file named like a logo or placeholder, which are
 * usually the outlet's brand rather than the story. Any covering article can lend it.
 */
export const USABLE_IMAGE = sql`a.image_url ~* '^https://[^/]+/'
  and a.image_url !~* '\\.(svg|gif)([?#]|$)'
  and a.image_url !~* '(logo|placeholder|default[-_]?(image|og|share)|favicon|avatar|blank)'`;

/** Outlets are counted like `clusters.source_count`: one per outlet domain (else per source). */
const OUTLET_KEY = sql`coalesce(a.outlet_domain, 'source:' || a.source_id)`;

export type CardRow = {
  id: string;
  title: string;
  category: string;
  story_at: Date | string;
  updated_at: Date | string;
  source_count: number;
  hot_score: number;
  hot_display: number;
  why_hot: string[] | null;
  url: string | null;
  outlet: string | null;
  outlet_domain: string | null;
  excerpt: string | null;
  outlets: OutletRef[] | null;
  image_url: string | null;
  image_outlet: string | null;
  share_hook: string | null;
  /** Cached `{ basis, data }` of the current content version, if any. */
  tldr: { data?: { bullets?: unknown } } | null;
  whatsapp: { data?: { lines?: unknown } } | null;
  reactions: Record<string, number> | null;
};

export async function selectCards(opts: {
  where: SQL;
  order: SQL;
  limit: number;
}): Promise<CardRow[]> {
  const { rows } = await getDb().execute<CardRow>(sql`
    with picked as (
      select c.id, c.title, c.category, c.last_updated_at, c.source_count, c.hot_score,
             c.hot_display, c.why_hot, c.representative_article_id, c.share_hook,
             c.content_version, ${STORY_AT} as story_at,
             row_number() over (order by ${opts.order}) as ord
      from clusters c
      where ${opts.where}
      order by ${opts.order}
      limit ${opts.limit}
    )
    select p.id::text as id, p.title, p.category, p.story_at, p.last_updated_at as updated_at,
           p.source_count, p.hot_score, p.hot_display, p.why_hot,
           rep.url, rep.outlet, rep.domain as outlet_domain, rep.excerpt, outs.outlets,
           img.image_url, img.outlet as image_outlet,
           p.share_hook,
           (select s.content from summaries s where s.cluster_id = p.id and s.mode = 'tldr'
              and s.content_version = p.content_version) as tldr,
           (select s.content from summaries s where s.cluster_id = p.id and s.mode = 'whatsapp'
              and s.content_version = p.content_version) as whatsapp,
           (select jsonb_object_agg(x.emoji, x.n) from (
              select r.emoji, count(*)::int as n from reactions r
              where r.cluster_id = p.id group by r.emoji) x) as reactions
    from picked p
    left join lateral (
      select a.url, coalesce(a.outlet, s.name) as outlet, ${ARTICLE_DOMAIN} as domain, a.excerpt
      from articles a join sources s on s.id = a.source_id
      where a.cluster_id = p.id
      order by (a.id = p.representative_article_id) desc, s.weight desc, a.fetched_at asc
      limit 1
    ) rep on true
    left join lateral (
      select a.image_url, coalesce(a.outlet, s.name) as outlet
      from articles a join sources s on s.id = a.source_id
      where a.cluster_id = p.id and ${USABLE_IMAGE}
      order by (a.id = p.representative_article_id) desc, s.weight desc, a.fetched_at asc
      limit 1
    ) img on true
    left join lateral (
      select jsonb_agg(jsonb_build_object('name', o.name, 'domain', o.domain)
                       order by o.w desc, o.t asc) as outlets
      from (
        select max(coalesce(a.outlet, s.name)) as name, max(${ARTICLE_DOMAIN}) as domain,
               max(s.weight) as w, min(coalesce(a.published_at, a.fetched_at)) as t
        from articles a join sources s on s.id = a.source_id
        where a.cluster_id = p.id
        group by ${OUTLET_KEY}
        order by w desc, t asc
        limit ${CARD_MAX_OUTLETS}
      ) o
    ) outs on true
    order by p.ord`);
  return rows;
}

const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * ≤ 30 words of the feed's own description. Feeds that only repeat the headline (Google
 * News, some HN items) get no excerpt rather than the title twice.
 */
export function cardExcerpt(excerpt: string | null, title: string): string | null {
  let text = plainText(excerpt);
  if (!text) return null;
  const t = squash(title);
  if (t && squash(text).startsWith(t)) {
    const rest = text.slice(Math.min(text.length, title.length));
    // "Headline - Publisher", "Headline Comments", "Headline. More…" repeat the headline:
    // drop it. "Gemini 4 Live bring faster audio…" is a sentence that opens with it: keep.
    if (!/^\s+\p{Ll}/u.test(rest) || /^\s+comments?\b/i.test(rest)) {
      text = rest.replace(/^[\s\-–—:|·.,;]+/, '');
    }
  }
  if (/^comments?$/i.test(text) || text.split(/\s+/).length < 4) return null;
  return truncateWords(text, EXCERPT_MAX_WORDS);
}

export function toCard(r: CardRow): StoryCardData {
  return {
    id: r.id,
    title: r.title,
    category: isCategory(r.category) ? r.category : 'Big Tech',
    storyAt: iso(r.story_at),
    updatedAt: iso(r.updated_at),
    sourceCount: r.source_count,
    outlets: (r.outlets ?? []).filter((o) => o.domain),
    hotDisplay: r.hot_display,
    whyHot: r.why_hot ?? [],
    url: r.url ?? '',
    outlet: r.outlet ?? '',
    outletDomain: r.outlet_domain ?? '',
    excerpt: cardExcerpt(r.excerpt, r.title),
    image: r.image_url ? { url: r.image_url, credit: r.image_outlet ?? '' } : null,
    share: shareOf(r),
    reactions: reactionCounts(r.reactions),
  };
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];

/**
 * The share button's extras: the picker's hook (else the WhatsApp blurb) and 2 TL;DR bullets,
 * leaving out lines that only rephrase the headline they go under.
 */
function shareOf(r: CardRow): StoryShare {
  const own = (lines: string[]) =>
    lines.map((l) => l.trim()).filter((l) => !restatesHeadline(l, r.title));
  const [hook] = own(strings([r.share_hook]));
  const blurb = own(strings(r.whatsapp?.data?.lines)).join('\n');
  return {
    hook: hook || blurb || null,
    bullets: own(strings(r.tldr?.data?.bullets)).slice(0, 2),
  };
}

/** Cards for `ids`, in that order (missing ids are skipped). */
export async function cardsById(ids: readonly string[]): Promise<StoryCardData[]> {
  if (ids.length === 0) return [];
  const list = sql`${JSON.stringify(ids)}::jsonb`;
  const rows = await selectCards({
    where: sql`c.id::text in (select jsonb_array_elements_text(${list}))`,
    order: sql`array_position(array(select jsonb_array_elements_text(${list})), c.id::text)`,
    limit: ids.length,
  });
  return rows.map(toCard);
}
