import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BreakingForBot, DigestForBot } from './api.ts';
import { Ledger } from './ledger.ts';
import { postBreaking, postDigest, type PostDeps } from './poster.ts';

const GROUP = '120363000000000001@g.us';
const NOW = new Date('2026-12-03T03:00:20Z'); // 08:30 IST
const DIGEST: DigestForBot = { date: '2026-12-03', text: '☀️ *TechPulse · Top 5*', postedAt: null };
const STORY: BreakingForBot = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Big launch',
  text: '🚨 *Breaking*\n🔥 *Big launch*',
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(
  opts: {
    digests?: (DigestForBot | null)[];
    connected?: boolean;
    markFails?: boolean;
    story?: BreakingForBot | null;
    ledgerDir?: string;
  } = {},
) {
  const dir = opts.ledgerDir ?? mkdtempSync(path.join(tmpdir(), 'wa-bot-'));
  dirs.push(dir);
  const sent: string[] = [];
  const slept: number[] = [];
  const typed: number[] = [];
  const digests = opts.digests ?? [DIGEST];
  let reads = 0;
  const api = {
    todayDigest: vi.fn(async () => digests[Math.min(reads++, digests.length - 1)] ?? null),
    markDigestPosted: vi.fn(async () => {
      if (opts.markFails) throw new Error('network down');
      return { alreadyPosted: false };
    }),
    breaking: vi.fn(async () => (opts.story === undefined ? STORY : opts.story)),
    markBreakingPosted: vi.fn(async () => {
      if (opts.markFails) throw new Error('network down');
    }),
  };
  const wa = {
    connected: opts.connected ?? true,
    typing: vi.fn(async (_jid: string, ms: number) => void typed.push(ms)),
    send: vi.fn(async (jid: string, text: string) => {
      expect(jid).toBe(GROUP);
      sent.push(text);
    }),
  };
  const log = { info: vi.fn(), warn: vi.fn() };
  const deps: PostDeps = {
    api,
    wa,
    ledger: new Ledger(dir),
    groupJid: GROUP,
    log,
    sleep: async (ms) => void slept.push(ms),
    random: () => 0.5,
    now: () => NOW,
  };
  return { deps, api, wa, log, sent, slept, typed, dir };
}

describe('postDigest', () => {
  it('waits, shows typing, sends once and tells the site', async () => {
    const t = setup();
    expect(await postDigest(t.deps)).toEqual({
      status: 'posted',
      date: '2026-12-03',
      marked: true,
    });
    expect(t.slept).toEqual([22_500]); // 5 s + half of the 35 s spread
    expect(t.typed).toEqual([3_000]);
    expect(t.sent).toEqual([DIGEST.text]);
    expect(t.api.markDigestPosted).toHaveBeenCalledWith('2026-12-03');

    // Idempotent: the next run sends nothing.
    expect(await postDigest(t.deps)).toEqual({
      status: 'already-posted',
      date: '2026-12-03',
      by: 'bot',
    });
    expect(t.sent).toHaveLength(1);
  });

  it('does nothing when someone already posted it from the site', async () => {
    const t = setup({ digests: [{ ...DIGEST, postedAt: '2026-12-03T02:59:00Z' }] });
    expect(await postDigest(t.deps)).toEqual({
      status: 'already-posted',
      date: '2026-12-03',
      by: 'site',
    });
    expect(t.slept).toEqual([]);
    expect(t.wa.send).not.toHaveBeenCalled();
  });

  it('checks again after the wait, in case someone posted it meanwhile', async () => {
    const t = setup({ digests: [DIGEST, { ...DIGEST, postedAt: '2026-12-03T03:00:10Z' }] });
    expect(await postDigest(t.deps)).toMatchObject({ status: 'already-posted', by: 'site' });
    expect(t.wa.send).not.toHaveBeenCalled();
  });

  it('sends the text read after the wait (the newest stored version)', async () => {
    const t = setup({ digests: [DIGEST, { ...DIGEST, text: 'newer text' }] });
    await postDigest(t.deps);
    expect(t.sent).toEqual(['newer text']);
  });

  it('waits for a connection and for a digest', async () => {
    const offline = setup({ connected: false });
    expect(await postDigest(offline.deps)).toEqual({
      status: 'waiting',
      reason: 'not connected to WhatsApp',
    });
    expect(offline.api.todayDigest).not.toHaveBeenCalled();

    const empty = setup({ digests: [null] });
    expect(await postDigest(empty.deps)).toEqual({ status: 'no-digest-yet' });
  });

  it('when the site missed the post, the next run only records it', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wa-bot-'));
    const first = setup({ markFails: true, ledgerDir: dir });
    expect(await postDigest(first.deps)).toEqual({
      status: 'posted',
      date: '2026-12-03',
      marked: false,
    });
    expect(first.log.warn).toHaveBeenCalled();

    // After a restart (a new ledger object reading the same file), with the site reachable.
    const second = setup({ ledgerDir: dir });
    expect(await postDigest(second.deps)).toMatchObject({ status: 'already-posted', by: 'bot' });
    expect(second.api.markDigestPosted).toHaveBeenCalledWith('2026-12-03');
    expect(second.wa.send).not.toHaveBeenCalled();
    expect(second.deps.ledger.digest('2026-12-03')?.markedAt).not.toBeNull();
  });
});

describe('postBreaking', () => {
  it('posts at most one breaking story a day', async () => {
    const t = setup();
    expect(await postBreaking(t.deps, '2026-12-03')).toEqual({
      status: 'posted',
      storyId: STORY.id,
      marked: true,
    });
    expect(t.sent).toEqual([STORY.text]);
    expect(t.api.markBreakingPosted).toHaveBeenCalledWith(STORY.id);

    t.api.breaking.mockResolvedValue({ ...STORY, id: '00000000-0000-4000-8000-000000000002' });
    expect(await postBreaking(t.deps, '2026-12-03')).toEqual({ status: 'done-today' });
    expect(t.sent).toHaveLength(1);
    // The next day is a new day.
    expect(await postBreaking(t.deps, '2026-12-04')).toMatchObject({ status: 'posted' });
    expect(t.sent).toHaveLength(2);
  });

  it('posts nothing when there is no breaking story, or offline', async () => {
    expect(await postBreaking(setup({ story: null }).deps, '2026-12-03')).toEqual({
      status: 'none',
    });
    expect(await postBreaking(setup({ connected: false }).deps, '2026-12-03')).toEqual({
      status: 'waiting',
      reason: 'not connected to WhatsApp',
    });
  });

  it('never sends a story twice, even when the site missed the first post', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wa-bot-'));
    const first = setup({ markFails: true, ledgerDir: dir });
    expect(await postBreaking(first.deps, '2026-12-03')).toMatchObject({ marked: false });
    const again = setup({ ledgerDir: dir });
    expect(await postBreaking(again.deps, '2026-12-03')).toEqual({ status: 'done-today' });
    expect(again.api.markBreakingPosted).toHaveBeenCalledWith(STORY.id);
    expect(again.wa.send).not.toHaveBeenCalled();
  });
});
