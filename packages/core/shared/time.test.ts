import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatDigestDate,
  formatIstDateTime,
  isDateString,
  isNightCadence,
  isQuietHours,
  istDateString,
  resolveDateParam,
  startOfZonedDay,
  tzOffsetMs,
  weekStartOf,
  zonedParts,
  zonedTimeToUtc,
} from './time';

// 2026-12-03T18:45:00Z = 2026-12-04 00:15 IST (Friday)
const LATE_UTC = new Date('2026-12-03T18:45:00Z');

describe('IST helpers', () => {
  it('reports the IST offset as +05:30', () => {
    expect(tzOffsetMs(new Date('2026-06-01T00:00:00Z'))).toBe(5.5 * 3_600_000);
    expect(tzOffsetMs(new Date('2026-12-01T00:00:00Z'))).toBe(5.5 * 3_600_000);
  });

  it('rolls the IST date over before the UTC date does', () => {
    expect(istDateString(LATE_UTC)).toBe('2026-12-04');
    expect(istDateString(new Date('2026-12-03T18:29:59Z'))).toBe('2026-12-03');
    expect(istDateString(new Date('2026-12-03T18:30:00Z'))).toBe('2026-12-04');
  });

  it('splits a UTC instant into IST wall-clock parts', () => {
    expect(zonedParts(LATE_UTC)).toMatchObject({
      year: 2026,
      month: 12,
      day: 4,
      hour: 0,
      minute: 15,
      weekday: 5,
    });
  });

  it('converts IST wall-clock time to UTC and back', () => {
    const utc = zonedTimeToUtc(2026, 12, 3, 8, 30);
    expect(utc.toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(startOfZonedDay('2026-12-04').toISOString()).toBe('2026-12-03T18:30:00.000Z');
  });

  it('knows quiet hours (23:00–07:30) and night cadence (00:00–07:00)', () => {
    const at = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return zonedTimeToUtc(2026, 12, 3, h ?? 0, m ?? 0);
    };
    expect(isQuietHours(at('22:59'))).toBe(false);
    expect(isQuietHours(at('23:00'))).toBe(true);
    expect(isQuietHours(at('03:00'))).toBe(true);
    expect(isQuietHours(at('07:29'))).toBe(true);
    expect(isQuietHours(at('07:30'))).toBe(false);
    expect(isNightCadence(at('00:00'))).toBe(true);
    expect(isNightCadence(at('06:59'))).toBe(true);
    expect(isNightCadence(at('07:00'))).toBe(false);
    expect(isNightCadence(at('23:59'))).toBe(false);
  });

  it('formats digest dates like "Thu, 3 Dec"', () => {
    expect(formatDigestDate('2026-12-03')).toBe('Thu, 3 Dec');
    expect(formatDigestDate('2027-01-01')).toBe('Fri, 1 Jan');
  });

  it('computes the Monday of the IST week', () => {
    expect(weekStartOf(new Date('2026-12-03T06:00:00Z'))).toBe('2026-11-30'); // Thu
    expect(weekStartOf(zonedTimeToUtc(2026, 12, 6, 10, 0))).toBe('2026-11-30'); // Sun 10:00 IST
    expect(weekStartOf(zonedTimeToUtc(2026, 12, 7, 0, 5))).toBe('2026-12-07'); // Mon
  });

  it('validates and resolves digest date params', () => {
    expect(isDateString('2026-02-29')).toBe(false);
    expect(isDateString('2028-02-29')).toBe(true);
    expect(isDateString('2026-1-5')).toBe(false);
    expect(resolveDateParam('today', LATE_UTC)).toBe('2026-12-04');
    expect(resolveDateParam('2026-12-01')).toBe('2026-12-01');
    expect(resolveDateParam('yesterday')).toBeUndefined();
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('formatIstDateTime', () => {
  it('formats in IST with a 24-hour clock', () => {
    expect(formatIstDateTime('2026-12-03T10:35:00Z')).toBe('3 Dec 2026, 16:05 IST');
    expect(formatIstDateTime(new Date('2026-12-31T19:00:00Z'))).toBe('1 Jan 2027, 00:30 IST');
    expect(formatIstDateTime('not a date')).toBe('');
  });
});
