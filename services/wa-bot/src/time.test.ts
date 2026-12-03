import { describe, expect, it } from 'vitest';
import {
  dailyCron,
  inBreakingHours,
  inDigestWindow,
  isTimeZone,
  postDelayMs,
  typingMs,
  zonedParts,
} from './time.ts';

const IST = 'Asia/Kolkata';
const at = (utc: string) => new Date(utc);

describe('time', () => {
  it('reads the local date and minutes in IST', () => {
    expect(zonedParts(at('2026-12-03T03:00:00Z'), IST)).toEqual({
      date: '2026-12-03',
      minutes: 8 * 60 + 30,
    });
    // 00:30 IST is still the previous day in UTC.
    expect(zonedParts(at('2026-12-03T19:00:00Z'), IST)).toEqual({
      date: '2026-12-04',
      minutes: 30,
    });
  });

  it('turns HH:MM into a daily cron expression', () => {
    expect(dailyCron('08:30')).toBe('30 8 * * *');
    expect(dailyCron('00:05')).toBe('5 0 * * *');
  });

  it('keeps the digest window to the 3 hours after DIGEST_TIME', () => {
    const open = (utc: string) => inDigestWindow(at(utc), '08:30', IST);
    expect(open('2026-12-03T02:59:00Z')).toBe(false); // 08:29 IST
    expect(open('2026-12-03T03:00:00Z')).toBe(true); // 08:30
    expect(open('2026-12-03T05:59:00Z')).toBe(true); // 11:29
    expect(open('2026-12-03T06:00:00Z')).toBe(false); // 11:30
  });

  it('allows breaking posts between 08:00 and 22:00 only', () => {
    expect(inBreakingHours(at('2026-12-03T02:29:00Z'), IST)).toBe(false); // 07:59
    expect(inBreakingHours(at('2026-12-03T02:30:00Z'), IST)).toBe(true); // 08:00
    expect(inBreakingHours(at('2026-12-03T16:29:00Z'), IST)).toBe(true); // 21:59
    expect(inBreakingHours(at('2026-12-03T16:30:00Z'), IST)).toBe(false); // 22:00
  });

  it('waits 5–40 s before posting and types for 2–4 s', () => {
    expect(postDelayMs(() => 0)).toBe(5_000);
    expect(postDelayMs(() => 0.999999)).toBe(40_000);
    expect(typingMs(() => 0)).toBe(2_000);
    expect(typingMs(() => 0.999999)).toBe(4_000);
  });

  it('knows real time zones', () => {
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});
