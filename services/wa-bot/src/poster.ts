import type { SiteApi } from './api.ts';
import type { Ledger } from './ledger.ts';
import { postDelayMs, typingMs } from './time.ts';

/** The WhatsApp side, as posting needs it. */
export interface Sender {
  readonly connected: boolean;
  typing(jid: string, ms: number): Promise<void>;
  send(jid: string, text: string): Promise<void>;
}

export interface Log {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface PostDeps {
  api: Pick<SiteApi, 'todayDigest' | 'markDigestPosted' | 'breaking' | 'markBreakingPosted'>;
  wa: Sender;
  ledger: Ledger;
  groupJid: string;
  log: Log;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  now: () => Date;
}

export type DigestOutcome =
  | { status: 'posted'; date: string; marked: boolean }
  | { status: 'already-posted'; date: string; by: 'site' | 'bot' }
  | { status: 'no-digest-yet' }
  | { status: 'waiting'; reason: string };

/**
 * Posts today's digest to the group once (SPEC §10.3): fetch it, wait 5–40 s, check again
 * that nobody posted it meanwhile, show "typing…", send, then tell the site. Already posted
 * (by the site's "Posted it?" flow or by this bot): does nothing.
 */
export async function postDigest(d: PostDeps): Promise<DigestOutcome> {
  if (!d.wa.connected) return { status: 'waiting', reason: 'not connected to WhatsApp' };
  const first = await d.api.todayDigest();
  if (!first) return { status: 'no-digest-yet' };

  const sent = d.ledger.digest(first.date);
  if (sent) {
    // Sent earlier, but the site may not know yet (marking failed): finish that, never resend.
    if (!sent.markedAt) await markDigest(d, first.date, first.postedAt !== null);
    return { status: 'already-posted', date: first.date, by: 'bot' };
  }
  if (first.postedAt) return { status: 'already-posted', date: first.date, by: 'site' };

  await d.sleep(postDelayMs(d.random));
  const digest = await d.api.todayDigest();
  if (!digest) return { status: 'no-digest-yet' };
  if (digest.postedAt) return { status: 'already-posted', date: digest.date, by: 'site' };
  if (!d.wa.connected) return { status: 'waiting', reason: 'WhatsApp disconnected' };

  await d.wa.typing(d.groupJid, typingMs(d.random));
  await d.wa.send(d.groupJid, digest.text);
  d.ledger.recordDigestSent(digest.date, d.now());
  d.log.info({ date: digest.date, chars: digest.text.length }, 'digest posted to the group');
  const marked = await markDigest(d, digest.date, false).then(
    () => true,
    (err: unknown) => {
      d.log.warn({ err, date: digest.date }, 'posted, but the site did not record it yet');
      return false;
    },
  );
  return { status: 'posted', date: digest.date, marked };
}

async function markDigest(d: PostDeps, date: string, siteKnows: boolean): Promise<void> {
  if (!siteKnows) {
    const { alreadyPosted } = await d.api.markDigestPosted(date);
    // Someone tapped "Yes, posted" in the seconds before the bot sent it.
    if (alreadyPosted) d.log.warn({ date }, 'the site says it was posted already');
  }
  d.ledger.recordDigestMarked(date, d.now());
}

export type BreakingOutcome =
  | { status: 'posted'; storyId: string; marked: boolean }
  | { status: 'done-today' }
  | { status: 'none' }
  | { status: 'waiting'; reason: string };

/**
 * The optional breaking post: at most one a day, only a story the site flagged as breaking
 * (hot_display ≥ BREAKING_THRESHOLD, ≥ 6 outlets, claimed by the rank job).
 */
export async function postBreaking(d: PostDeps, today: string): Promise<BreakingOutcome> {
  const done = d.ledger.breakingOn(today);
  if (done) {
    if (!done.markedAt) await markBreaking(d, done.storyId);
    return { status: 'done-today' };
  }
  if (!d.wa.connected) return { status: 'waiting', reason: 'not connected to WhatsApp' };
  const story = await d.api.breaking();
  if (!story) return { status: 'none' };
  if (d.ledger.breakingSent(story.id)) {
    await markBreaking(d, story.id);
    return { status: 'done-today' };
  }

  await d.sleep(postDelayMs(d.random));
  if (!d.wa.connected) return { status: 'waiting', reason: 'WhatsApp disconnected' };
  await d.wa.typing(d.groupJid, typingMs(d.random));
  await d.wa.send(d.groupJid, story.text);
  d.ledger.recordBreakingSent(today, story.id, d.now());
  d.log.info({ storyId: story.id, title: story.title }, 'breaking story posted to the group');
  const marked = await markBreaking(d, story.id).then(
    () => true,
    (err: unknown) => {
      d.log.warn({ err, storyId: story.id }, 'posted, but the site did not record it yet');
      return false;
    },
  );
  return { status: 'posted', storyId: story.id, marked };
}

async function markBreaking(d: PostDeps, storyId: string): Promise<void> {
  await d.api.markBreakingPosted(storyId);
  d.ledger.recordBreakingMarked(storyId, d.now());
}
