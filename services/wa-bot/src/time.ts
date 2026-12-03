/** Wall-clock helpers for the bot's schedule (everything is in TIMEZONE, Asia/Kolkata by default). */

/** The local date (YYYY-MM-DD) and minutes after local midnight of `date` in `timeZone`. */
export function zonedParts(date: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** `HH:MM` → minutes after midnight. */
export function parseHHMM(value: string): number {
  const [h = 0, m = 0] = value.split(':').map(Number);
  return h * 60 + m;
}

/** The node-cron expression that fires every day at `HH:MM`. */
export function dailyCron(hhmm: string): string {
  const minutes = parseHHMM(hhmm);
  return `${minutes % 60} ${Math.floor(minutes / 60)} * * *`;
}

/**
 * After DIGEST_TIME the digest may still go out for this long (an outage, a restart, no
 * Top 5 yet). The window ends at midnight at the latest.
 */
export const DIGEST_WINDOW_MIN = 180;

export function inDigestWindow(now: Date, digestTime: string, timeZone: string): boolean {
  const { minutes } = zonedParts(now, timeZone);
  const start = parseHHMM(digestTime);
  return minutes >= start && minutes < start + DIGEST_WINDOW_MIN;
}

/** Breaking posts only in the daytime, even when the site's quiet hours would allow more. */
export const BREAKING_HOURS = { from: 8 * 60, to: 22 * 60 } as const;

export function inBreakingHours(now: Date, timeZone: string): boolean {
  const { minutes } = zonedParts(now, timeZone);
  return minutes >= BREAKING_HOURS.from && minutes < BREAKING_HOURS.to;
}

/** 5–40 s before posting (SPEC §10.3), so the post doesn't land on the exact minute. */
export function postDelayMs(random: () => number): number {
  return 5_000 + Math.floor(random() * 35_001);
}

/** How long "typing…" shows: 2–4 s. */
export function typingMs(random: () => number): number {
  return 2_000 + Math.floor(random() * 2_001);
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
