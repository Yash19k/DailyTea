import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DigestForBot } from './api.ts';
import { Ledger } from './ledger.ts';
import type { PostDeps } from './poster.ts';
import { BotRunner } from './runner.ts';

const GROUP = '120363000000000001@g.us';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A runner whose clock the test moves (times are IST). */
function setup(opts: { breaking?: boolean; markFails?: () => boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wa-bot-'));
  dirs.push(dir);
  let now = new Date('2026-12-03T02:30:00Z'); // 08:00 IST
  const digestFor = (): DigestForBot => ({
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now),
    text: 'digest',
    postedAt: null,
  });
  const api = {
    todayDigest: vi.fn(async () => digestFor()),
    markDigestPosted: vi.fn(async () => {
      if (opts.markFails?.()) throw new Error('network down');
      return { alreadyPosted: false };
    }),
    breaking: vi.fn(async () => null),
    markBreakingPosted: vi.fn(async () => undefined),
  };
  const wa = {
    connected: true,
    typing: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined),
  };
  const log = { info: vi.fn(), warn: vi.fn() };
  const deps: PostDeps = {
    api,
    wa,
    ledger: new Ledger(dir),
    groupJid: GROUP,
    log,
    sleep: async () => undefined,
    random: () => 0,
    now: () => now,
  };
  const runner = new BotRunner(deps, {
    digestTime: '08:30',
    timeZone: 'Asia/Kolkata',
    breaking: opts.breaking ?? false,
  });
  const setIst = (date: string, hhmm: string) => {
    now = new Date(`${date}T${hhmm}:00+05:30`);
  };
  return { runner, api, wa, log, setIst };
}

describe('BotRunner', () => {
  it('posts inside the digest window, once a day', async () => {
    const t = setup();
    t.setIst('2026-12-03', '08:20');
    expect(await t.runner.digestTick()).toBeNull();
    t.setIst('2026-12-03', '08:30');
    expect(await t.runner.digestTick()).toMatchObject({ status: 'posted' });
    t.setIst('2026-12-03', '08:40');
    expect(await t.runner.digestTick()).toBeNull(); // done today: no request at all
    expect(t.api.todayDigest).toHaveBeenCalledTimes(2); // the read, and the check after the wait
    t.setIst('2026-12-04', '08:30');
    expect(await t.runner.digestTick()).toMatchObject({ status: 'posted', date: '2026-12-04' });
    expect(t.wa.send).toHaveBeenCalledTimes(2);
  });

  it('catches up after a late start, but not after the window', async () => {
    const t = setup();
    t.setIst('2026-12-03', '10:50');
    expect(await t.runner.digestTick()).toMatchObject({ status: 'posted' });
    const late = setup();
    late.setIst('2026-12-03', '11:40');
    expect(await late.runner.digestTick()).toBeNull();
    expect(late.api.todayDigest).not.toHaveBeenCalled();
  });

  it('keeps ticking until the site has recorded the post', async () => {
    let fail = true;
    const t = setup({ markFails: () => fail });
    t.setIst('2026-12-03', '08:30');
    expect(await t.runner.digestTick()).toMatchObject({ status: 'posted', marked: false });
    fail = false;
    t.setIst('2026-12-03', '08:40');
    expect(await t.runner.digestTick()).toMatchObject({ status: 'already-posted', by: 'bot' });
    t.setIst('2026-12-03', '08:50');
    expect(await t.runner.digestTick()).toBeNull();
    expect(t.wa.send).toHaveBeenCalledTimes(1);
  });

  it('runs one attempt at a time and survives a failing one', async () => {
    const t = setup();
    t.setIst('2026-12-03', '08:30');
    const [a, b] = await Promise.all([t.runner.digestTick(), t.runner.digestTick()]);
    expect([a?.status, b]).toEqual(['posted', null]);

    const broken = setup();
    broken.api.todayDigest.mockRejectedValueOnce(new Error('site down'));
    broken.setIst('2026-12-03', '08:30');
    expect(await broken.runner.digestTick()).toBeNull();
    expect(broken.log.warn).toHaveBeenCalled();
    broken.setIst('2026-12-03', '08:40');
    expect(await broken.runner.digestTick()).toMatchObject({ status: 'posted' });
  });

  it('checks for breaking news only when enabled, in the daytime', async () => {
    const off = setup();
    off.setIst('2026-12-03', '12:00');
    expect(await off.runner.breakingTick()).toBeNull();
    expect(off.api.breaking).not.toHaveBeenCalled();

    const on = setup({ breaking: true });
    on.setIst('2026-12-03', '23:00');
    expect(await on.runner.breakingTick()).toBeNull();
    on.setIst('2026-12-03', '12:00');
    expect(await on.runner.breakingTick()).toEqual({ status: 'none' });
  });
});
