/**
 * The TechPulse API, as the bot uses it (Authorization: Bearer BOT_TOKEN):
 *   GET  /api/digest/today?format=whatsapp   today's digest text (stored on first read)
 *   POST /api/digest/{date}/posted           {via: 'bot'}: idempotent
 *   GET  /api/bot/breaking                   a fresh breaking alert to post, or null
 *   POST /api/bot/breaking                   {storyId}: the bot posted it
 *   POST /api/bot/status                     heartbeat for /admin
 */

export type BotState = 'starting' | 'qr' | 'connected' | 'reconnecting' | 'logged_out';

export interface BotReport {
  state: BotState;
  detail?: string | null;
  lastPostedDate?: string | null;
  groupConfigured?: boolean;
  version?: string | null;
}

export interface DigestForBot {
  /** The digest's IST date, YYYY-MM-DD. */
  date: string;
  text: string;
  postedAt: string | null;
}

export interface BreakingForBot {
  id: string;
  title: string;
  text: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const TIMEOUT_MS = 20_000;

export class SiteApi {
  readonly #base: string;
  readonly #token: string;
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;

  constructor(opts: { siteUrl: string; token: string; version: string; fetch?: typeof fetch }) {
    this.#base = opts.siteUrl.replace(/\/+$/, '');
    this.#token = opts.token;
    this.#userAgent = `TechPulseBot/${opts.version} (WhatsApp digest bot)`;
    this.#fetch = opts.fetch ?? fetch;
  }

  async #request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#token}`,
      'User-Agent': this.#userAgent,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.#fetch(this.#base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
      } | null;
      throw new ApiError(
        res.status,
        err?.error?.code ?? 'http_error',
        err?.error?.message ?? `${method} ${path} answered ${res.status}`,
      );
    }
    return res;
  }

  /** Today's digest (the site stores it on this read), or null when there are no stories yet. */
  async todayDigest(): Promise<DigestForBot | null> {
    try {
      const res = await this.#request('GET', '/api/digest/today?format=whatsapp');
      const date = res.headers.get('x-digest-date');
      if (!date) throw new ApiError(res.status, 'bad_response', 'X-Digest-Date header missing');
      return { date, text: await res.text(), postedAt: res.headers.get('x-digest-posted-at') };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }

  async markDigestPosted(date: string): Promise<{ alreadyPosted: boolean }> {
    const res = await this.#request('POST', `/api/digest/${encodeURIComponent(date)}/posted`, {
      via: 'bot',
    });
    const body = (await res.json()) as { alreadyPosted?: boolean };
    return { alreadyPosted: body.alreadyPosted === true };
  }

  async breaking(): Promise<BreakingForBot | null> {
    const res = await this.#request('GET', '/api/bot/breaking');
    const body = (await res.json()) as { story: BreakingForBot | null };
    return body.story ?? null;
  }

  async markBreakingPosted(storyId: string): Promise<void> {
    await this.#request('POST', '/api/bot/breaking', { storyId });
  }

  async reportStatus(report: BotReport): Promise<void> {
    await this.#request('POST', '/api/bot/status', report);
  }
}
