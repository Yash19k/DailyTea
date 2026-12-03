import { z } from 'zod';
import { isTimeZone } from './time.ts';

/** Group JIDs look like 120363012345678901@g.us (older groups: <number>-<timestamp>@g.us). */
export const GROUP_JID = /^\d+(?:-\d+)?@g\.us$/;

const flag = z
  .string()
  .toLowerCase()
  .pipe(z.enum(['true', 'false', '1', '0']))
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  /** Off by default: without ENABLE_WA_BOT=true the process never connects to WhatsApp. */
  ENABLE_WA_BOT: flag.default(false),
  SITE_URL: z
    .url({ protocol: /^https?$/ })
    .transform((u) => u.replace(/\/+$/, ''))
    .optional(),
  BOT_TOKEN: z.string().min(32, 'BOT_TOKEN must be at least 32 characters').optional(),
  WA_GROUP_JID: z
    .string()
    .regex(GROUP_JID, 'WA_GROUP_JID looks like 120363…@g.us (`pnpm wa-bot:groups` lists them)')
    .optional(),
  DIGEST_TIME: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'DIGEST_TIME is HH:MM, like 08:30')
    .default('08:30'),
  TIMEZONE: z.string().refine(isTimeZone, 'TIMEZONE must be an IANA zone').default('Asia/Kolkata'),
  /** Optional breaking-news posts (max 1 a day), off by default. */
  WA_BOT_BREAKING: flag.default(false),
  AUTH_DIR: z.string().default('auth'),
  DATA_DIR: z.string().default('data'),
  HEALTH_HOST: z.string().default('127.0.0.1'),
  HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Config = z.output<typeof schema>;

/** Reads the environment. `KEY=` lines (empty values) count as unset. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const present = Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim())),
  );
  const parsed = schema.safeParse(present);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** What talking to the site needs (posting and status reports); `groups` needs neither. */
export function siteAccess(config: Config): { siteUrl: string; botToken: string } {
  const { SITE_URL: siteUrl, BOT_TOKEN: botToken } = config;
  if (!siteUrl || !botToken) {
    const missing = [!siteUrl && 'SITE_URL', !botToken && 'BOT_TOKEN'].filter(Boolean);
    throw new Error(`Set ${missing.join(' and ')} in .env (see .env.example).`);
  }
  return { siteUrl, botToken };
}
