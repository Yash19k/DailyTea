import { describe, expect, it } from 'vitest';
import { backoffDelay, chunk, KeyedSemaphore, mapLimit, sleep } from './concurrency';

describe('KeyedSemaphore', () => {
  it('limits concurrent holders per key and hands slots over in FIFO order', async () => {
    const sem = new KeyedSemaphore(2);
    const r1 = await sem.acquire('a.com');
    const r2 = await sem.acquire('a.com');
    expect(sem.activeCount('a.com')).toBe(2);

    const order: string[] = [];
    const p3 = sem.acquire('a.com').then((r) => (order.push('third'), r));
    const p4 = sem.acquire('a.com').then((r) => (order.push('fourth'), r));
    await sleep(5);
    expect(order).toEqual([]); // both waiting

    r1();
    const r3 = await p3;
    expect(order).toEqual(['third']);
    expect(sem.activeCount('a.com')).toBe(2);

    r2();
    const r4 = await p4;
    expect(order).toEqual(['third', 'fourth']);
    r3();
    r4();
    expect(sem.activeCount('a.com')).toBe(0);
  });

  it('keeps keys independent and ignores double release', async () => {
    const sem = new KeyedSemaphore(1);
    const a = await sem.acquire('a');
    const b = await sem.acquire('b'); // would block if keys were shared
    a();
    a(); // second call is a no-op
    expect(sem.activeCount('a')).toBe(0);
    expect(sem.activeCount('b')).toBe(1);
    b();
    expect(sem.activeCount('b')).toBe(0);
  });
});

describe('mapLimit', () => {
  it('preserves order and never exceeds the limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([30, 10, 20, 5, 15], 2, async (ms, i) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await sleep(ms);
      inFlight--;
      return i * 10;
    });
    expect(out).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
  });

  it('handles empty input', async () => {
    expect(await mapLimit([], 3, async (x) => x)).toEqual([]);
  });
});

describe('backoffDelay / chunk', () => {
  it('grows exponentially with jitter and respects the cap', () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const exp = Math.min(10_000, 500 * 2 ** attempt);
      const d = backoffDelay(attempt);
      expect(d).toBeGreaterThanOrEqual(Math.floor(exp / 2));
      expect(d).toBeLessThanOrEqual(exp);
    }
  });

  it('chunks arrays', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
