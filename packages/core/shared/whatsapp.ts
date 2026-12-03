import { formatDigestDate } from './time';

/**
 * WhatsApp message formats (SPEC §9). Pure and client-safe: the share button builds its
 * message in the browser, so it can open WhatsApp inside the tap (no network round trip).
 *
 * WhatsApp formatting is `*bold*`, `_italic_`, `~strike~` and backticks for monospace; it
 * has no escape character and turns plain URLs into links (previewing the first one).
 */

/** Our text must not open formatting by accident: lookalikes replace the markers. */
const LOOKALIKES: Record<string, string> = { '*': '∗', '~': '∼', '`': 'ˋ' };
const ITALIC_LOOKALIKE = 'ˍ';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * One line of plain text, safe inside a WhatsApp message: whitespace collapsed, `*`, `~`
 * and backticks replaced by lookalikes, and underscores that could start or end italics
 * (at a word edge) as well. Underscores inside words (`snake_case`) never format.
 */
export function escapeWhatsApp(text: string): string {
  return oneLine(text)
    .replace(/[*~`]/g, (c) => LOOKALIKES[c] ?? c)
    .replace(/(^|[\s([{"'])_|_(?=$|[\s)\]}.,!?;:"'])/g, (m) => m.replace('_', ITALIC_LOOKALIKE));
}

/** Several lines (a blurb): each escaped, blank ones dropped, at most `max`. */
export function escapeWhatsAppLines(text: string, max = 3): string[] {
  return text.split(/\r?\n/).map(escapeWhatsApp).filter(Boolean).slice(0, max);
}

export const WA_ME = 'https://wa.me/';

/** Opens WhatsApp (app or web) with the message pre-filled and the chat picker shown. */
export const waMeUrl = (text: string): string => `${WA_ME}?text=${encodeURIComponent(text)}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface StoryShareInput {
  headline: string;
  /** The picker's one-line hook, or the cached WhatsApp blurb (up to 3 lines). */
  hook?: string | null;
  /** TL;DR bullets; the first two are used. */
  bullets?: readonly string[];
  link: string;
  sourceCount: number;
}

/**
 * The single-story message (SPEC §9):
 *
 *     🔥 *{headline}*
 *     {hook}
 *
 *     • {tldr bullet 1}
 *     • {tldr bullet 2}
 *
 *     🔗 {link}
 *     _{N} sources covering this · via TechPulse_
 *
 * The hook and the bullets are left out when the story has none yet.
 */
export function storyShareText(s: StoryShareInput): string {
  const lines = [`🔥 *${escapeWhatsApp(s.headline)}*`];
  if (s.hook) lines.push(...escapeWhatsAppLines(s.hook));
  const bullets = (s.bullets ?? []).map(escapeWhatsApp).filter(Boolean).slice(0, 2);
  if (bullets.length > 0) lines.push('', ...bullets.map((b) => `• ${b}`));
  lines.push(
    '',
    `🔗 ${s.link.trim()}`,
    `_${plural(s.sourceCount, 'source', 'sources')} covering this · via TechPulse_`,
  );
  return lines.join('\n');
}

/** The link a share points at: the original article, or our story page (SHARE_LINK_TARGET). */
export function shareLink(
  story: { id: string; url: string },
  target: 'original' | 'story',
  siteUrl: string,
): string {
  return target === 'story' || !story.url
    ? `${siteUrl.replace(/\/+$/, '')}/story/${story.id}`
    : story.url;
}

export const DIGEST_MAX_CHARS = 1500;

export interface DigestShareItem {
  headline: string;
  hook?: string | null;
  url: string;
}

export interface DigestShareInput {
  siteUrl: string;
  /** IST date, `YYYY-MM-DD`. */
  date: string;
  items: readonly DigestShareItem[];
  /** Rising trend terms; the first three are used. */
  trending?: readonly string[];
}

const words = (text: string, max: number): string => {
  const parts = text.split(' ');
  return parts.length <= max ? text : `${parts.slice(0, max).join(' ')}…`;
};

const chars = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/**
 * The daily digest (SPEC §9), at most 1,500 characters. Our digest page's URL comes first
 * so WhatsApp previews it (its OG image shows the Top 5). When the message is too long,
 * hooks are shortened, then dropped, then headlines are shortened.
 */
export function digestText(d: DigestShareInput): string {
  const items = d.items.map((i) => ({
    headline: escapeWhatsApp(i.headline),
    hook: i.hook ? escapeWhatsApp(i.hook) : '',
    url: i.url.trim(),
  }));
  const trending = (d.trending ?? []).map(escapeWhatsApp).filter(Boolean).slice(0, 3);

  const build = (hookWords: number, headlineChars: number): string => {
    const lines = [
      `${d.siteUrl.replace(/\/+$/, '')}/digest/${d.date}`,
      `☀️ *TechPulse · Top 5 for ${formatDigestDate(d.date)}*`,
    ];
    items.forEach((item, i) => {
      lines.push('', `*${i + 1}. ${chars(item.headline, headlineChars)}*`);
      if (item.hook && hookWords > 0) lines.push(words(item.hook, hookWords));
      lines.push(item.url);
    });
    if (trending.length > 0) lines.push('', `📈 Trending: ${trending.join(' · ')}`);
    return lines.join('\n');
  };

  const attempts: Array<[number, number]> = [
    [Infinity, Infinity],
    [14, Infinity],
    [10, Infinity],
    [7, Infinity],
    [0, Infinity],
    [0, 90],
    [0, 70],
    [0, 50],
  ];
  let text = '';
  for (const [hookWords, headlineChars] of attempts) {
    text = build(hookWords, headlineChars);
    if (text.length <= DIGEST_MAX_CHARS) return text;
  }
  return text; // only reachable with absurdly long URLs
}
