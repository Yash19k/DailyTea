import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { shares } from '../db/schema';
import { resetDb } from '../test/db';
import { addCluster } from '../test/fixtures';
import { NotFoundError, RateLimitError } from '../util/errors';
import { enforceRateLimit, RATE_LIMITS } from './limits';
import { lastSharesOf, recordShare } from './shares';

const NOW = new Date('2026-12-03T06:00:00Z');
const LATER = new Date(NOW.getTime() + 60_000);
const DEVICE = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7b9c0a3f';

beforeEach(resetDb);
afterAll(closeDb);

describe('recordShare', () => {
  it('stores the share with a cleaned nickname; lastSharesOf reports the latest', async () => {
    const c = await addCluster({ title: 'OpenAI launches Dots' });
    expect(
      await recordShare({
        clusterId: c.id,
        deviceId: DEVICE,
        nickname: '  Riya\n ',
        channel: 'whatsapp',
        now: NOW,
      }),
    ).toEqual({ nickname: 'Riya', at: NOW.toISOString() });
    await recordShare({
      clusterId: c.id,
      deviceId: null,
      nickname: '   ',
      channel: 'copy',
      now: LATER,
    });

    const rows = await getDb().select().from(shares);
    expect(rows.map((r) => [r.channel, r.nickname, r.deviceId])).toEqual(
      expect.arrayContaining([
        ['whatsapp', 'Riya', DEVICE],
        ['copy', null, null],
      ]),
    );
    const last = await lastSharesOf([c.id, randomUUID()]);
    expect([...last]).toEqual([[c.id, { nickname: null, at: LATER.toISOString() }]]);
  });

  it('rejects unknown stories', async () => {
    await expect(
      recordShare({ clusterId: randomUUID(), deviceId: null, nickname: null, channel: 'copy' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('enforceRateLimit', () => {
  it('limits each device per IST day, and each IP more loosely', async () => {
    const { perDevice, perIp } = RATE_LIMITS.summary;
    const ip = '203.0.113.7';
    for (let i = 0; i < perDevice; i++)
      await enforceRateLimit('summary', { deviceId: DEVICE, ip }, NOW);
    await expect(enforceRateLimit('summary', { deviceId: DEVICE, ip }, NOW)).rejects.toBeInstanceOf(
      RateLimitError,
    );
    // Other routes, other devices and the next IST day have their own counts.
    await enforceRateLimit('react', { deviceId: DEVICE, ip }, NOW);
    await enforceRateLimit('summary', { deviceId: DEVICE, ip }, new Date('2026-12-03T18:30:00Z'));

    // Fresh device ids from one IP stop at the IP limit (the refused call above counted
    // for the device key only).
    let used = perDevice;
    while (used < perIp) {
      await enforceRateLimit('summary', { deviceId: randomUUID(), ip }, NOW);
      used++;
    }
    await expect(
      enforceRateLimit('summary', { deviceId: randomUUID(), ip }, NOW),
    ).rejects.toBeInstanceOf(RateLimitError);
    await enforceRateLimit('summary', { deviceId: randomUUID(), ip: '198.51.100.1' }, NOW);
  });
});
