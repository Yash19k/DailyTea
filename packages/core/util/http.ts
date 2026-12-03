import { userAgent } from '../env';
import { backoffDelay, KeyedSemaphore, sleep } from './concurrency';
import { AppError } from './errors';

/**
 * Polite HTTP client (SPEC §3.3): our User-Agent, 10 s timeout, 2 retries with
 * exponential backoff + jitter (honours Retry-After), ≤2 concurrent requests per host,
 * conditional GET (ETag / If-Modified-Since) and a response size cap.
 */

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_RETRIES = 2;
export const DEFAULT_MAX_BYTES = 6 * 1024 * 1024;
const MAX_PER_HOST = 2;

const hostLimiter = new KeyedSemaphore(MAX_PER_HOST);

export interface HttpOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  accept?: string;
  timeoutMs?: number;
  retries?: number;
  maxBytes?: number;
  /** Conditional GET validators from the previous fetch. */
  etag?: string | null;
  lastModified?: string | null;
  /** 'manual' returns 3xx responses instead of following them. */
  redirect?: 'follow' | 'manual';
  /** Keep the raw bytes in `bytes` (images) instead of decoding `body` as text. */
  binary?: boolean;
}

export interface HttpResult {
  status: number;
  ok: boolean;
  notModified: boolean;
  /** Final URL after redirects. */
  url: string;
  headers: Headers;
  body: string;
  /** Raw body, only with `binary: true` (then `body` is empty). */
  bytes?: Uint8Array;
  etag: string | null;
  lastModified: string | null;
}

export class HttpError extends AppError {
  constructor(
    message: string,
    public readonly httpStatus: number | null,
    public readonly url: string,
  ) {
    super('http_error', message, 502);
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function retryAfterMs(res: Response): number | undefined {
  const value = res.headers.get('retry-after');
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.min(secs * 1000, 15_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(Math.max(0, date - Date.now()), 15_000) : undefined;
}

function charsetOf(contentType: string | null): string {
  const m = contentType ? /charset="?([\w-]+)"?/i.exec(contentType) : null;
  return (m?.[1] ?? 'utf-8').toLowerCase();
}

async function readBytes(res: Response, maxBytes: number, url: string): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(`Response exceeds ${maxBytes} bytes`, res.status, url);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return bytes;
}

function decodeBody(res: Response, bytes: Uint8Array): string {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charsetOf(res.headers.get('content-type')));
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(bytes);
}

function isAbortLike(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

export async function httpRequest(url: string, opts: HttpOptions = {}): Promise<HttpResult> {
  const {
    method = 'GET',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries = DEFAULT_RETRIES,
    maxBytes = DEFAULT_MAX_BYTES,
    redirect = 'follow',
  } = opts;
  const host = new URL(url).host;
  const headers: Record<string, string> = {
    'user-agent': userAgent(),
    accept: opts.accept ?? '*/*',
    'accept-language': 'en-IN,en;q=0.9',
    ...opts.headers,
  };
  if (opts.etag) headers['if-none-match'] = opts.etag;
  if (opts.lastModified) headers['if-modified-since'] = opts.lastModified;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const release = await hostLimiter.acquire(host);
    let wait: number | undefined;
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: opts.body,
        redirect,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
        wait = retryAfterMs(res) ?? backoffDelay(attempt);
        await res.body?.cancel().catch(() => undefined);
        lastError = new HttpError(`HTTP ${res.status}`, res.status, url);
      } else {
        const bytes =
          method === 'HEAD' || res.status === 304
            ? new Uint8Array(0)
            : await readBytes(res, maxBytes, url);
        return {
          status: res.status,
          ok: res.ok,
          notModified: res.status === 304,
          url: res.url || url,
          headers: res.headers,
          body: opts.binary ? '' : decodeBody(res, bytes),
          ...(opts.binary ? { bytes } : {}),
          etag: res.headers.get('etag'),
          lastModified: res.headers.get('last-modified'),
        };
      }
    } catch (err) {
      if (err instanceof HttpError) throw err; // size cap: not retryable
      lastError = isAbortLike(err)
        ? new HttpError(`Timed out after ${timeoutMs} ms`, null, url)
        : new HttpError(
            err instanceof Error ? (err.cause as Error)?.message || err.message : String(err),
            null,
            url,
          );
      if (attempt < retries) wait = backoffDelay(attempt);
    } finally {
      release();
    }
    if (wait !== undefined) await sleep(wait);
  }
  throw lastError instanceof Error ? lastError : new HttpError('Request failed', null, url);
}

/** GET that throws on non-2xx/304 responses. */
export async function httpGet(url: string, opts: HttpOptions = {}): Promise<HttpResult> {
  const res = await httpRequest(url, opts);
  if (!res.ok && !res.notModified) {
    throw new HttpError(`HTTP ${res.status} for ${url}`, res.status, url);
  }
  return res;
}

export async function httpGetJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  const res = await httpGet(url, { accept: 'application/json', ...opts });
  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new HttpError(`Invalid JSON from ${url}`, res.status, url);
  }
}
