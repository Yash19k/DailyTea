import { plainText, truncateChars } from '../../shared/format';

export const EXCERPT_MAX_CHARS = 300;
export const TITLE_MAX_CHARS = 300;
/** Feed bodies at least this long are kept as content_text, saving a page fetch. */
export const FEED_FULLTEXT_MIN_CHARS = 1500;
export const CONTENT_MAX_CHARS = 20_000;

export function cleanTitle(raw: string | null | undefined): string {
  return truncateChars(plainText(raw), TITLE_MAX_CHARS);
}

/**
 * Aggregator items (Techmeme) read "F5 plans to acquire Zenity for $750M; PitchBook: it was
 * valued at … (Assaf Gilead/Globes)": the headline is the first clause, without the trailing
 * "(Author/Publication)" credit. Text without that shape is returned unchanged.
 */
export function aggregatorTitle(title: string): string {
  const noCredit = title.replace(/\s*\([^()]{2,80}\)\s*$/, '').trim();
  const first = noCredit.split(/;\s+/)[0]?.trim() ?? noCredit;
  // Keep the whole line when the first clause is too short to stand alone.
  return first.split(/\s+/).length >= 4 ? first : noCredit || title;
}

/** Aggregator excerpts open with "Author / Publication:" — drop that credit. */
export function aggregatorExcerpt(excerpt: string | null): string | null {
  if (!excerpt) return excerpt;
  const rest = excerpt.replace(/^[^:]{2,80}?\/[^:]{2,80}?\s*:\s*/, '');
  return rest || excerpt;
}

export function makeExcerpt(raw: string | null | undefined): string | null {
  const text = plainText(raw);
  return text ? truncateChars(text, EXCERPT_MAX_CHARS) : null;
}

/** Drops impossible dates: future ones become `now`, pre-2000 ones become null. */
export function sanitizeDate(
  value: Date | string | number | null | undefined,
  now: Date,
): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  const t = d.getTime();
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(2000, 0, 1)) return null;
  if (t > now.getTime() + 3_600_000) return now;
  return d;
}

export function isWithinAge(
  date: Date | null | undefined,
  now: Date,
  maxAgeHours?: number,
): boolean {
  if (!maxAgeHours || !date) return true;
  return now.getTime() - date.getTime() <= maxAgeHours * 3_600_000;
}

export function firstImageInHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  const src = m?.[1];
  return src && /^https?:\/\//i.test(src) ? src : null;
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export const HUMAN_DATE_RE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i;
const ISO_DATE_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

/** "Oct 26, 2026" / "April 08, 2026" / "2026-10-26" → noon UTC that day. */
export function parseHumanDate(text: string | null | undefined): Date | null {
  if (!text) return null;
  const m = HUMAN_DATE_RE.exec(text);
  if (m) {
    const month = MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    if (month !== undefined) return new Date(Date.UTC(Number(m[3]), month, Number(m[2]), 12));
  }
  const iso = ISO_DATE_RE.exec(text);
  if (iso) return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12));
  return null;
}

export function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'string' ? Number(value.replace(/[,\s]/g, '')) : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
