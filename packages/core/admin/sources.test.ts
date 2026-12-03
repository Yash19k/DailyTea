import { describe, expect, it } from 'vitest';
import { sourceState } from './sources';

const NOW = new Date('2026-12-03T06:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

const healthy = {
  enabled: true,
  disabledReason: null,
  lastStatus: 'ok' as const,
  lastFetchedAt: minutesAgo(10),
  brittle: false,
  lastItemCount: 12,
  fetchEveryMinutes: 20,
  consecutiveFailures: 0,
};

describe('sourceState', () => {
  it('is ok for a source fetched on time', () => {
    expect(sourceState(healthy, NOW)).toEqual({ state: 'ok', note: null });
  });

  it('is red when auto-disabled, grey when turned off by hand', () => {
    expect(
      sourceState({ ...healthy, enabled: false, disabledReason: '5 failures in a row' }, NOW),
    ).toEqual({ state: 'down', note: '5 failures in a row' });
    expect(sourceState({ ...healthy, enabled: false }, NOW).state).toBe('off');
  });

  it('is red while the last fetch failed', () => {
    const s = sourceState({ ...healthy, lastStatus: 'error', consecutiveFailures: 2 }, NOW);
    expect(s.state).toBe('down');
    expect(s.note).toContain('2 in a row');
  });

  it('warns when a brittle scraper finds nothing (SPEC §3.2)', () => {
    expect(
      sourceState({ ...healthy, brittle: true, lastStatus: 'empty', lastItemCount: 0 }, NOW).state,
    ).toBe('warn');
    // An RSS feed with nothing new is normal.
    expect(sourceState({ ...healthy, lastStatus: 'empty', lastItemCount: 0 }, NOW).state).toBe(
      'ok',
    );
  });

  it('warns when a source has not been fetched for hours', () => {
    expect(sourceState({ ...healthy, lastFetchedAt: minutesAgo(300) }, NOW)).toEqual({
      state: 'warn',
      note: 'No fetch for 5 h',
    });
    // Hourly night cadence is not stale.
    expect(sourceState({ ...healthy, lastFetchedAt: minutesAgo(70) }, NOW).state).toBe('ok');
    expect(sourceState({ ...healthy, lastFetchedAt: null }, NOW).state).toBe('warn');
  });
});
