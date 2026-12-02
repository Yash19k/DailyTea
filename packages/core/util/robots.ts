import robotsParser from 'robots-parser';
import { getLogger } from './logger';
import { httpRequest } from './http';

/**
 * robots.txt checks for pages we crawl (listing scrapes, GitHub Trending, article
 * extraction). Feeds and JSON APIs are fetched as a feed reader would and are not
 * gated here. RFC 9309 semantics: 4xx → everything allowed; 5xx/unreachable → assume
 * everything is disallowed (re-checked sooner). Cached per origin for 24 h.
 */

export const ROBOTS_AGENT = 'TechPulseBot';
const TTL_MS = 24 * 3_600_000;
const ERROR_TTL_MS = 3_600_000;

type Rules =
  | { kind: 'parsed'; robot: ReturnType<typeof robotsParser> }
  | { kind: 'allow-all' }
  | { kind: 'deny-all' };

const cache = new Map<string, { rules: Rules; expires: number }>();

async function loadRules(origin: string): Promise<Rules> {
  const robotsUrl = `${origin}/robots.txt`;
  try {
    const res = await httpRequest(robotsUrl, {
      timeoutMs: 6_000,
      retries: 1,
      maxBytes: 512 * 1024,
    });
    if (res.status >= 200 && res.status < 300) {
      return { kind: 'parsed', robot: robotsParser(robotsUrl, res.body) };
    }
    if (res.status >= 400 && res.status < 500) return { kind: 'allow-all' };
    return { kind: 'deny-all' };
  } catch (err) {
    getLogger('robots').debug({ err, origin }, 'robots.txt unreachable → disallow');
    return { kind: 'deny-all' };
  }
}

export async function isAllowedByRobots(url: string): Promise<boolean> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  const now = Date.now();
  let entry = cache.get(origin);
  if (!entry || entry.expires < now) {
    const rules = await loadRules(origin);
    entry = { rules, expires: now + (rules.kind === 'deny-all' ? ERROR_TTL_MS : TTL_MS) };
    cache.set(origin, entry);
  }
  switch (entry.rules.kind) {
    case 'allow-all':
      return true;
    case 'deny-all':
      return false;
    case 'parsed':
      return entry.rules.robot.isAllowed(url, ROBOTS_AGENT) !== false;
  }
}

/** Test helper. */
export function clearRobotsCache(): void {
  cache.clear();
}
