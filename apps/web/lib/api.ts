import { AppError, getLogger, RateLimitError } from '@techpulse/core/util';

/**
 * Route-handler helpers: every error leaves as `{ error: { code, message } }` (SPEC §8.4).
 * Handlers stay thin: validate → call core → respond.
 */

export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return Response.json({ error: { code, message } }, { status, headers });
}

/** Shared feed data: browsers revalidate, the CDN may serve it for 30 s. */
export const SHORT_CACHE = 'public, max-age=0, s-maxage=30, stale-while-revalidate=120';

export async function handle(name: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof AppError && err.status < 500) {
      const headers =
        err instanceof RateLimitError && err.retryAfterSec
          ? { 'Retry-After': String(err.retryAfterSec) }
          : undefined;
      return errorResponse(err.status, err.code, err.message, headers);
    }
    getLogger(`api.${name}`).error({ err }, 'request failed');
    if (err instanceof AppError) return errorResponse(err.status, err.code, err.message);
    return errorResponse(500, 'internal', 'Something went wrong. Please try again.');
  }
}
