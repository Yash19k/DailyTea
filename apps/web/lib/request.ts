import { isIP } from 'node:net';
import { isStoryId, resolveMergedClusterId } from '@techpulse/core/feed';
import type { Requester } from '@techpulse/core/group';
import {
  DEVICE_COOKIE,
  DEVICE_HEADER,
  isDeviceId,
  NICKNAME_COOKIE,
  NICKNAME_HEADER,
  normalizeNickname,
} from '@techpulse/core/shared';
import { getEnv } from '@techpulse/core/env';
import { AppError, NotFoundError, ValidationError } from '@techpulse/core/util';
import type { z } from 'zod';

/** Request parsing for route handlers (server only). */

function cookieValue(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The caller's IP, from what the deployment makes trustworthy (CLIENT_IP_SOURCE):
 * - `function-url`: the Lambda event's `requestContext.http.sourceIp`, which Lambda Web
 *   Adapter hands on in the `x-amzn-request-context` header (it replaces a header of that
 *   name sent by the client). Never X-Forwarded-For: the function URL passes the client's
 *   value through untouched (seen on production, 2026-12-03);
 * - `cloudfront`: `x-viewer-ip`, set by a CloudFront function, trusted only while
 *   middleware.ts turns away requests without CloudFront's secret header;
 * - default (local dev, tests): the first X-Forwarded-For entry, else X-Real-IP. A client can
 *   forge those; the daily LLM caps are the hard cost limit.
 */
export function clientIp(req: Request): string | null {
  const env = getEnv();
  if (env.CLIENT_IP_SOURCE === 'function-url') return requestContextIp(req);
  const forwarded = (req.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (env.CLIENT_IP_SOURCE === 'cloudfront') {
    // Without the secret the request may not have come through CloudFront at all.
    if (env.ORIGIN_VERIFY_SECRET) return req.headers.get('x-viewer-ip')?.trim() || null;
    return forwarded.at(-1) ?? null;
  }
  return forwarded[0] || req.headers.get('x-real-ip')?.trim() || null;
}

/** `sourceIp` from the request context Lambda Web Adapter forwards (function URL or API Gateway). */
function requestContextIp(req: Request): string | null {
  const raw = req.headers.get('x-amzn-request-context');
  if (!raw) return null;
  try {
    const ctx = JSON.parse(raw) as {
      http?: { sourceIp?: unknown };
      identity?: { sourceIp?: unknown };
    };
    const ip = ctx.http?.sourceIp ?? ctx.identity?.sourceIp;
    return typeof ip === 'string' && isIP(ip) ? ip : null;
  } catch {
    return null;
  }
}

function headerNickname(raw: string): string | null {
  try {
    return normalizeNickname(decodeURIComponent(raw));
  } catch {
    return normalizeNickname(raw);
  }
}

/** Who is asking (SPEC §11.2): device id and nickname from headers, cookies as fallback. */
export function requester(req: Request): Requester {
  const device = req.headers.get(DEVICE_HEADER) ?? cookieValue(req, DEVICE_COOKIE);
  const nick = req.headers.get(NICKNAME_HEADER);
  return {
    deviceId: isDeviceId(device) ? device : null,
    nickname:
      nick !== null ? headerNickname(nick) : normalizeNickname(cookieValue(req, NICKNAME_COOKIE)),
    ip: clientIp(req),
  };
}

/**
 * The JSON body, validated against `schema` (400 otherwise). Requiring a JSON content type
 * also means another site can't post here with a plain HTML form.
 */
export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.output<S>> {
  if (!req.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new AppError('unsupported_media_type', 'Send the request body as JSON.', 415);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ValidationError('The request body is not valid JSON.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ValidationError(
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request',
    );
  }
  return parsed.data;
}

/**
 * Runs a story route. A story merged into another answers 308 with the same route on the
 * surviving story (fetch re-sends POST bodies on 308); an unknown id answers 404.
 */
export async function forStory(
  id: string,
  route: (id: string) => string,
  run: (id: string) => Promise<Response>,
): Promise<Response> {
  if (!isStoryId(id)) throw new NotFoundError('Story not found');
  try {
    return await run(id);
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    const into = await resolveMergedClusterId(id);
    if (!into) throw err;
    return new Response(null, { status: 308, headers: { Location: route(into) } });
  }
}
