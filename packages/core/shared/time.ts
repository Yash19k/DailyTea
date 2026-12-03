/**
 * Time-zone helpers. Everything is stored in UTC; IST (Asia/Kolkata) is used only for
 * display, "today", quiet hours and schedules. Client-safe (Intl only).
 */

export const IST_TZ = 'Asia/Kolkata';

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    formatters.set(tz, f);
  }
  return f;
}

export function zonedParts(date: Date, tz: string = IST_TZ): ZonedParts {
  const out: Partial<ZonedParts> = {};
  for (const p of formatterFor(tz).formatToParts(date)) {
    switch (p.type) {
      case 'year':
        out.year = Number(p.value);
        break;
      case 'month':
        out.month = Number(p.value);
        break;
      case 'day':
        out.day = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24;
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
      case 'second':
        out.second = Number(p.value);
        break;
      case 'weekday':
        out.weekday = WEEKDAYS[p.value] ?? 0;
        break;
      default:
        break;
    }
  }
  return out as ZonedParts;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** `YYYY-MM-DD` of `date` in the given zone (default IST). */
export function zonedDateString(date: Date = new Date(), tz: string = IST_TZ): string {
  const p = zonedParts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export const istDateString = (date: Date = new Date()): string => zonedDateString(date, IST_TZ);

/** Offset of `tz` from UTC at `date`, in ms (IST → +19 800 000). */
export function tzOffsetMs(date: Date, tz: string = IST_TZ): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in `tz` to the UTC instant. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  tz: string = IST_TZ,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - tzOffsetMs(new Date(guess), tz);
  // Re-check once in case the guess crossed a DST boundary (not an issue for IST).
  const second_ = guess - tzOffsetMs(new Date(first), tz);
  return new Date(second_);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateString(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function splitDate(dateStr: string): [number, number, number] {
  const m = DATE_RE.exec(dateStr);
  if (!m) throw new Error(`Invalid date string: ${dateStr}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** UTC instant at which `YYYY-MM-DD` starts in `tz`. */
export function startOfZonedDay(dateStr: string, tz: string = IST_TZ): Date {
  const [y, m, d] = splitDate(dateStr);
  return zonedTimeToUtc(y, m, d, 0, 0, 0, tz);
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = splitDate(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** `today` | `YYYY-MM-DD` → IST date string, or undefined if invalid. */
export function resolveDateParam(param: string, now: Date = new Date()): string | undefined {
  if (param === 'today') return istDateString(now);
  return isDateString(param) ? param : undefined;
}

const minutesOfDay = (p: ZonedParts) => p.hour * 60 + p.minute;

/** Quiet hours for pushes: 23:00–07:30 IST (SPEC §11.6). */
export function isQuietHours(date: Date = new Date(), tz: string = IST_TZ): boolean {
  const m = minutesOfDay(zonedParts(date, tz));
  return m >= 23 * 60 || m < 7 * 60 + 30;
}

/** Night cadence for ingestion: 00:00–07:00 IST fetches hourly (SPEC §12). */
export function isNightCadence(date: Date = new Date(), tz: string = IST_TZ): boolean {
  return zonedParts(date, tz).hour < 7;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** `2026-12-03` → `Thu, 3 Dec` (digest header, SPEC §9). */
export function formatDigestDate(dateStr: string): string {
  const [y, m, d] = splitDate(dateStr);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${SHORT_DAYS[dow]}, ${d} ${SHORT_MONTHS[m - 1]}`;
}

/** "3 Dec 2026, 16:05 IST": deterministic, so server and client render the same text. */
export function formatIstDateTime(input: Date | string): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const p = zonedParts(date, IST_TZ);
  return `${p.day} ${SHORT_MONTHS[p.month - 1]} ${p.year}, ${pad(p.hour)}:${pad(p.minute)} IST`;
}

/** Monday (IST) of the week containing `date`, as `YYYY-MM-DD`. */
export function weekStartOf(date: Date = new Date(), tz: string = IST_TZ): string {
  const p = zonedParts(date, tz);
  const today = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const sinceMonday = (p.weekday + 6) % 7;
  return addDays(today, -sinceMonday);
}

export function hoursBetween(from: Date, to: Date = new Date()): number {
  return (to.getTime() - from.getTime()) / 3_600_000;
}

/** Parses `HH:MM` into minutes after midnight. */
export function parseHHMM(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
