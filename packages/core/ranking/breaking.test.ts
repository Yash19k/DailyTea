import { describe, expect, it } from 'vitest';
import { isBreakingEligible, pickBreaking, type BreakingCandidate } from './breaking';

// IST = UTC+5:30
const NOON_IST = new Date('2026-12-03T06:30:00Z');
const at = (iso: string) => new Date(iso);

const cand = (o: Partial<BreakingCandidate> = {}): BreakingCandidate => ({
  id: 'c1',
  hotScore: 1,
  hotDisplay: 99,
  sourceCount: 7,
  displayed: true,
  isPromotional: false,
  isTechRelevant: true,
  breakingAlertedAt: null,
  ageH: 2,
  ...o,
});
const opts = (o: Partial<{ now: Date; alertedToday: number }> = {}) => ({
  threshold: 97,
  now: NOON_IST,
  alertedToday: 0,
  ...o,
});

describe('isBreakingEligible', () => {
  it('needs the threshold, 6+ outlets, a fresh visible story, not yet alerted', () => {
    expect(isBreakingEligible(cand(), 97)).toBe(true);
    expect(isBreakingEligible(cand({ hotDisplay: 96 }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ sourceCount: 5 }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ ageH: 13 }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ displayed: false }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ isTechRelevant: false }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ isPromotional: true }), 97)).toBe(false);
    expect(isBreakingEligible(cand({ breakingAlertedAt: NOON_IST }), 97)).toBe(false);
  });
});

describe('pickBreaking', () => {
  it('picks the hottest eligible story, one per run', () => {
    const pick = pickBreaking(
      [
        cand({ id: 'a', hotScore: 2 }),
        cand({ id: 'b', hotScore: 5 }),
        cand({ id: 'c', hotScore: 9, sourceCount: 3 }),
      ],
      opts(),
    );
    expect(pick?.id).toBe('b');
  });

  it('stays silent during quiet hours (23:00–07:30 IST)', () => {
    expect(pickBreaking([cand()], opts({ now: at('2026-12-03T17:29:00Z') }))?.id).toBe('c1'); // 22:59
    expect(pickBreaking([cand()], opts({ now: at('2026-12-03T17:30:00Z') }))).toBeNull(); // 23:00
    expect(pickBreaking([cand()], opts({ now: at('2026-12-03T01:59:00Z') }))).toBeNull(); // 07:29
    expect(pickBreaking([cand()], opts({ now: at('2026-12-03T02:00:00Z') }))?.id).toBe('c1'); // 07:30
  });

  it('sends at most two a day', () => {
    expect(pickBreaking([cand()], opts({ alertedToday: 1 }))?.id).toBe('c1');
    expect(pickBreaking([cand()], opts({ alertedToday: 2 }))).toBeNull();
  });

  it('returns null when nothing qualifies', () => {
    expect(pickBreaking([], opts())).toBeNull();
    expect(pickBreaking([cand({ hotDisplay: 80 })], opts())).toBeNull();
  });
});
