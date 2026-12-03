import type { BotReport, BotState, SiteApi } from './api.ts';
import type { Log } from './poster.ts';

/** /admin counts a bot silent for 20 minutes as down. */
export const HEARTBEAT_MS = 5 * 60_000;

/**
 * Reports the bot's state to the site (POST /api/bot/status) on every change and every
 * 5 minutes. The site pushes the admin's devices when the state turns `logged_out`.
 */
export class StatusReporter {
  readonly #api: Pick<SiteApi, 'reportStatus'>;
  readonly #extra: () => Omit<BotReport, 'state' | 'detail'>;
  readonly #log: Log;
  #state: BotState = 'starting';
  #detail: string | null = null;
  #since = new Date();
  #timer: NodeJS.Timeout | null = null;
  #queue: Promise<void> = Promise.resolve();

  constructor(opts: {
    api: Pick<SiteApi, 'reportStatus'>;
    extra: () => Omit<BotReport, 'state' | 'detail'>;
    log: Log;
  }) {
    this.#api = opts.api;
    this.#extra = opts.extra;
    this.#log = opts.log;
  }

  get state(): BotState {
    return this.#state;
  }
  get detail(): string | null {
    return this.#detail;
  }
  get since(): Date {
    return this.#since;
  }

  set(state: BotState, detail: string | null): void {
    if (state === this.#state && detail === this.#detail) return;
    if (state !== this.#state) this.#since = new Date();
    this.#state = state;
    this.#detail = detail;
    this.report();
  }

  start(): void {
    this.report();
    this.#timer = setInterval(() => this.report(), HEARTBEAT_MS);
  }

  /** Queued, so reports reach the site in order; a failed one is logged, not retried. */
  report(): void {
    const report: BotReport = { state: this.#state, detail: this.#detail, ...this.#extra() };
    this.#queue = this.#queue
      .then(() => this.#api.reportStatus(report))
      .catch((err: unknown) => this.#log.warn({ err }, 'status report failed'));
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    await this.#queue;
  }
}
