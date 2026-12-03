import { z } from 'zod';

/**
 * Every environment variable the app reads, validated once with zod.
 * Optional secrets stay optional here: features that need them check for them and
 * degrade (no Gemini key → lexical clustering + extractive summaries, etc.).
 * Use `requireEnv()` where a value is mandatory for the current operation.
 */

const csv = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );

const boolish = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .default('false')
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const thinking = z.enum(['minimal', 'low', 'medium', 'high']).optional();

/** Bluesky shows handles as "@name.bsky.social"; its API wants them without the "@". */
const bskyHandle = (s: string) => s.trim().replace(/^@/, '');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Database
  DATABASE_URL: z.string().optional(),
  DATABASE_URL_UNPOOLED: z.string().optional(),
  DB_DRIVER: z.enum(['auto', 'pg', 'neon']).default('auto'),
  DB_POOL_MAX: z.coerce.number().int().positive().default(5),

  // LLM
  LLM_PROVIDER: z.enum(['gemini', 'bedrock', 'openai', 'mock', 'none']).default('gemini'),
  EMBEDDING_PROVIDER: z.enum(['auto', 'gemini', 'openai', 'mock', 'none']).default('auto'),
  GEMINI_API_KEY: z.string().optional(),
  LLM_MODEL_FAST: z.string().default('gemini-3.5-flash-lite'),
  LLM_MODEL_SMART: z.string().default('gemini-3.8-flash'),
  LLM_THINKING_FAST: thinking,
  LLM_THINKING_SMART: thinking,
  EMBEDDING_MODEL: z.string().default('gemini-embedding-2'),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(768),
  /** Texts embedded per minute (Gemini's free tier counts every text: 100/min/model). */
  EMBED_TEXTS_PER_MINUTE: z.coerce.number().int().positive().default(100),
  BEDROCK_MODEL_ID: z.string().default('apac.amazon.nova-lite-v1:0'),
  BEDROCK_MODEL_FAST: z.string().optional(),
  BEDROCK_REGION: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL_FAST: z.string().default('gpt-6-luna'),
  OPENAI_MODEL_SMART: z.string().default('gpt-6.1-terra'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  LLM_DAILY_CALL_CAP: z.coerce.number().int().nonnegative().default(800),

  // Sources
  BLUESKY_HANDLE: z.string().transform(bskyHandle).optional(),
  BLUESKY_APP_PASSWORD: z.string().optional(),
  BLUESKY_WATCHLIST: csv.transform((handles) => handles.map(bskyHandle)),
  BLUESKY_QUERIES: z
    .string()
    .default('AI,LLM,OpenAI,Anthropic,Gemini,open source model,AWS')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),

  // App
  SITE_URL: z.url().default('http://localhost:3000'),
  TIMEZONE: z.string().default('Asia/Kolkata'),
  DIGEST_TIME: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'DIGEST_TIME must be HH:MM')
    .default('08:30'),
  BREAKING_THRESHOLD: z.coerce.number().min(0).max(100).default(97),
  SHARE_LINK_TARGET: z.enum(['original', 'story']).default('original'),
  // Calibrated for gemini-embedding-2 (CLAUDE.md "Tuned thresholds"); SPEC starts at 0.86 / 0.78.
  CLUSTER_HIGH: z.coerce.number().min(0).max(1).default(0.92),
  CLUSTER_LOW: z.coerce.number().min(0).max(1).default(0.86),
  ADMIN_TOKEN: z.string().min(32, 'ADMIN_TOKEN must be ≥32 chars').optional(),
  /**
   * Shared secret CloudFront sends as `x-origin-verify` (services/web/template.yaml). When
   * set, the site answers 403 to requests that bypass CloudFront.
   */
  ORIGIN_VERIFY_SECRET: z.string().min(32, 'ORIGIN_VERIFY_SECRET must be ≥32 chars').optional(),
  /**
   * Where the caller's IP comes from (rate limits): the first X-Forwarded-For entry (local),
   * the Lambda request context's sourceIp (function URL), or CloudFront's x-viewer-ip.
   */
  CLIENT_IP_SOURCE: z
    .enum(['first-forwarded', 'function-url', 'cloudfront'])
    .default('first-forwarded'),
  BOT_TOKEN: z.string().min(32, 'BOT_TOKEN must be ≥32 chars').optional(),

  // Push
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@example.com'),

  // AWS
  AWS_REGION: z.string().default('ap-south-1'),
  SSM_PREFIX: z.string().optional(),
  INGEST_QUEUE_URL: z.string().optional(),
  PROCESS_QUEUE_URL: z.string().optional(),
  /**
   * The jobs stack's admin-run function. When set, /admin's "run now" buttons invoke it
   * asynchronously; unset (local), they run the jobs inside the web server.
   */
  ADMIN_RUN_FUNCTION: z.string().optional(),

  // Optional WhatsApp bot
  ENABLE_WA_BOT: boolish,
  WA_GROUP_JID: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Empty strings ("KEY=" in .env files) mean "unset". */
function cleanedProcessEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && v.trim() !== '') out[k] = v.trim();
  }
  return out;
}

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(cleanedProcessEnv());
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${issues.join('\n')}`);
  }
  cached = parsed.data;
  return cached;
}

/** Forget the cached env (tests, or after loading secrets from SSM). */
export function resetEnvCache(): void {
  cached = undefined;
}

type RequiredKeys = {
  [K in keyof Env]-?: undefined extends Env[K] ? K : never;
}[keyof Env];

export function requireEnv<K extends RequiredKeys>(key: K): NonNullable<Env[K]> {
  const value = getEnv()[key];
  if (value === undefined || value === null || value === '') {
    throw new Error(`Missing required environment variable ${key}`);
  }
  return value as NonNullable<Env[K]>;
}

export const userAgent = (): string => `TechPulseBot/1.0 (+${getEnv().SITE_URL}/about)`;
