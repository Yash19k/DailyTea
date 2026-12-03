import { describe, expect, it } from 'vitest';
import { rateWindow } from './rate-limit';

describe('rateWindow', () => {
  it('uses the IST calendar day', () => {
    // 20:00 UTC is already 01:30 the next day in India.
    expect(rateWindow('ist-day', new Date('2026-12-03T20:00:00Z'))).toEqual({
      start: new Date('2026-12-03T18:30:00Z'),
      end: new Date('2026-12-04T18:30:00Z'),
    });
    expect(rateWindow('ist-day', new Date('2026-12-03T18:29:59Z')).start).toEqual(
      new Date('2026-12-02T18:30:00Z'),
    );
  });

  it('cuts fixed windows from the epoch', () => {
    expect(rateWindow({ ms: 60_000 }, new Date('2026-12-03T10:15:42Z'))).toEqual({
      start: new Date('2026-12-03T10:15:00Z'),
      end: new Date('2026-12-03T10:16:00Z'),
    });
  });
});
