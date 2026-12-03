import {
  postBreaking,
  postDigest,
  type BreakingOutcome,
  type DigestOutcome,
  type PostDeps,
} from './poster.ts';
import { inBreakingHours, inDigestWindow, zonedParts } from './time.ts';

/**
 * When to try posting. The digest: at DIGEST_TIME, then on every 10-minute tick inside its
 * 3-hour window until it is out, so a restart or a dropped connection catches up the same
 * morning. Breaking (optional): every 15 minutes in the daytime. One attempt at a time.
 */
export class BotRunner {
  readonly #deps: PostDeps;
  readonly #digestTime: string;
  readonly #timeZone: string;
  readonly #breaking: boolean;
  /** Local dates whose digest is out and recorded (by the bot or by someone on the site). */
  readonly #doneDates = new Set<string>();
  #busy = false;

  constructor(deps: PostDeps, opts: { digestTime: string; timeZone: string; breaking: boolean }) {
    this.#deps = deps;
    this.#digestTime = opts.digestTime;
    this.#timeZone = opts.timeZone;
    this.#breaking = opts.breaking;
  }

  /** Null when there was nothing to try (outside the window, done today, or busy). */
  async digestTick(): Promise<DigestOutcome | null> {
    const now = this.#deps.now();
    if (!inDigestWindow(now, this.#digestTime, this.#timeZone)) return null;
    const today = zonedParts(now, this.#timeZone).date;
    if (this.#doneDates.has(today)) return null;
    return this.#exclusive('digest', async () => {
      const outcome = await postDigest(this.#deps);
      // A post the site hasn't recorded yet ('posted', marked: false) is finished next tick.
      const done =
        outcome.status === 'already-posted' || (outcome.status === 'posted' && outcome.marked);
      if (done) this.#doneDates.add(today);
      return outcome;
    });
  }

  async breakingTick(): Promise<BreakingOutcome | null> {
    if (!this.#breaking) return null;
    const now = this.#deps.now();
    if (!inBreakingHours(now, this.#timeZone)) return null;
    const today = zonedParts(now, this.#timeZone).date;
    return this.#exclusive('breaking', () => postBreaking(this.#deps, today));
  }

  async #exclusive<T>(what: string, attempt: () => Promise<T>): Promise<T | null> {
    if (this.#busy) return null;
    this.#busy = true;
    try {
      return await attempt();
    } catch (err) {
      this.#deps.log.warn({ err }, `${what} attempt failed; the next tick tries again`);
      return null;
    } finally {
      this.#busy = false;
    }
  }
}
