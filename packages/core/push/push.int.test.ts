import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { pushSubscriptions } from '../db/schema';
import { resetEnvCache } from '../env';
import type { PushPrefs } from '../shared/domain';
import { resetDb } from '../test/db';
import { pushBreaking } from './breaking';
import { MAX_PUSH_FAILURES, pushToSubscribers } from './send';
import { deletePushSubscription, getPushPrefs, savePushSubscription } from './subscriptions';

const sendNotification = vi.fn<(sub: { endpoint: string }, body: string) => Promise<void>>();
vi.mock('web-push', () => {
  const api = {
    sendNotification: (sub: { endpoint: string }, body: string) => sendNotification(sub, body),
    generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
  };
  return { default: api, ...api };
});

const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA', auth: 'tBHItJI5svbpez7KI4CCXg' };
const add = (name: string, prefs: Partial<PushPrefs>, failures = 0) =>
  savePushSubscription({
    subscription: { endpoint: `https://push.example.com/${name}`, keys },
    prefs: { digest: true, breaking: false, categories: [], ...prefs },
    deviceId: null,
  }).then(() =>
    failures
      ? getDb().update(pushSubscriptions).set({ failures }).where(eqEndpoint(name))
      : undefined,
  );

const eqEndpoint = (name: string) =>
  eq(pushSubscriptions.endpoint, `https://push.example.com/${name}`);

const statusError = (statusCode: number) =>
  Object.assign(new Error(`HTTP ${statusCode}`), { statusCode });

beforeEach(async () => {
  await resetDb();
  sendNotification.mockReset();
  vi.stubEnv('VAPID_PUBLIC_KEY', 'BPublicKeyForTests');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'privateKeyForTests');
  resetEnvCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});
afterAll(closeDb);

describe('subscriptions', () => {
  it('upserts by endpoint and deletes', async () => {
    await add('a', { digest: true });
    await add('a', { digest: false, breaking: true, categories: ['Security'] });
    expect(await getDb().select().from(pushSubscriptions)).toHaveLength(1);
    expect(await getPushPrefs('https://push.example.com/a')).toEqual({
      digest: false,
      breaking: true,
      categories: ['Security'],
    });
    expect(await deletePushSubscription('https://push.example.com/a')).toBe(true);
    expect(await deletePushSubscription('https://push.example.com/a')).toBe(false);
    expect(await getPushPrefs('https://push.example.com/a')).toBeNull();
  });
});

describe('pushToSubscribers', () => {
  it('sends to the devices that want it and drops dead endpoints', async () => {
    await add('ok', { digest: true });
    await add('no-digest', { digest: false });
    await add('gone', { digest: true });
    await add('flaky', { digest: true });
    await add('dying', { digest: true }, MAX_PUSH_FAILURES - 1);
    sendNotification.mockImplementation(async (sub) => {
      if (sub.endpoint.endsWith('/gone')) throw statusError(410);
      if (sub.endpoint.endsWith('/flaky') || sub.endpoint.endsWith('/dying'))
        throw statusError(500);
    });

    const result = await pushToSubscribers((p) => p.digest, {
      title: 'Top 5',
      body: 'Tap to send it to the group.',
      url: '/digest/today',
    });
    expect(result).toEqual({ sent: 1, removed: 2, failed: 1 });
    expect(sendNotification).toHaveBeenCalledTimes(4);
    expect(JSON.parse(sendNotification.mock.calls[0]![1])).toMatchObject({ url: '/digest/today' });

    const rows = await getDb().select().from(pushSubscriptions);
    const byName = new Map(rows.map((r) => [r.endpoint.split('/').at(-1), r]));
    expect([...byName.keys()].sort()).toEqual(['flaky', 'no-digest', 'ok']);
    expect(byName.get('ok')?.lastSuccessAt).toBeInstanceOf(Date);
    expect(byName.get('flaky')?.failures).toBe(1);
  });

  it('does nothing without VAPID keys', async () => {
    vi.stubEnv('VAPID_PRIVATE_KEY', '');
    resetEnvCache();
    await add('ok', {});
    const result = await pushToSubscribers(() => true, { title: 't', body: 'b', url: '/' });
    expect(result.skipped).toMatch(/VAPID/);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe('pushBreaking', () => {
  it('reaches breaking subscribers whose categories match (none picked = all)', async () => {
    sendNotification.mockResolvedValue(undefined);
    await add('all', { breaking: true });
    await add('security', { breaking: true, categories: ['Security'] });
    await add('ai', { breaking: true, categories: ['AI & LLMs'] });
    await add('off', { breaking: false });
    const result = await pushBreaking({
      clusterId: '00000000-0000-4000-8000-000000000001',
      title: 'Big outage',
      category: 'Security',
      sourceCount: 7,
      hotDisplay: 99,
      whyHot: [],
      alertedAt: new Date(),
    });
    expect(result.sent).toBe(2);
    const endpoints = sendNotification.mock.calls.map(([s]) => s.endpoint.split('/').at(-1)).sort();
    expect(endpoints).toEqual(['all', 'security']);
    expect(JSON.parse(sendNotification.mock.calls[0]![1])).toMatchObject({
      title: '🚨 Breaking · 7 outlets',
      body: 'Big outage',
      url: '/story/00000000-0000-4000-8000-000000000001',
    });
  });
});
