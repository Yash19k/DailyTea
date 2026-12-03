import { getEnv } from '@techpulse/core/env';

/** Server-only helpers for pages and layouts. */

/** The time this request is rendered; client clocks start from it (no hydration drift). */
export function requestTime(): number {
  return Date.now();
}

export function siteUrl(): string {
  return getEnv().SITE_URL.replace(/\/$/, '');
}
