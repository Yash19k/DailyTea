/**
 * `pnpm aws:secrets` — writes the production configuration to SSM Parameter Store under
 * /techpulse/prod/<NAME> (SPEC §13.3), where the Lambdas and the web server read it at
 * startup. Prints names and what changed, never values.
 *
 * - Settings and API keys come from the root .env.local (LLM models, thresholds, Gemini key…).
 * - ADMIN_TOKEN, BOT_TOKEN and the VAPID keys are generated once for production and then
 *   kept (they are not copied from .env.local). So is the CloudFront origin secret, which
 *   lives outside /techpulse/prod/ (/techpulse/web/ORIGIN_VERIFY_SECRET): the web stack
 *   hands it to the function only when CloudFront is enabled.
 * - DATABASE_URL comes from the techpulse-base stack (RDS endpoint + master password),
 *   SITE_URL from the techpulse-web stack once it exists.
 * The RDS master password itself lives at /techpulse/db/MASTER_PASSWORD (created here
 * before the first `pnpm deploy:base`).
 */
import './_env';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  GetParameterCommand,
  GetParametersByPathCommand,
  ParameterNotFound,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { generateVapidKeys } from '@techpulse/core/push';
import {
  DB_PASSWORD_PARAMETER,
  ORIGIN_SECRET_PARAMETER,
  REGION,
  SSM_PREFIX,
  STACKS,
  stackOutputs,
} from './_aws';

const ssm = new SSMClient({ region: REGION });
const TAGS = [{ Key: 'project', Value: 'techpulse' }];

/** Plain settings copied from .env.local when set there. */
const SETTINGS = [
  'LLM_PROVIDER',
  'EMBEDDING_PROVIDER',
  'LLM_MODEL_FAST',
  'LLM_MODEL_SMART',
  'LLM_THINKING_FAST',
  'LLM_THINKING_SMART',
  'EMBEDDING_MODEL',
  'EMBEDDING_DIM',
  'EMBED_TEXTS_PER_MINUTE',
  'LLM_DAILY_CALL_CAP',
  'BEDROCK_MODEL_ID',
  'BEDROCK_MODEL_FAST',
  'BEDROCK_REGION',
  'OPENAI_MODEL_FAST',
  'OPENAI_MODEL_SMART',
  'OPENAI_EMBEDDING_MODEL',
  'BLUESKY_WATCHLIST',
  'BLUESKY_QUERIES',
  'TIMEZONE',
  'DIGEST_TIME',
  'BREAKING_THRESHOLD',
  'SHARE_LINK_TARGET',
  'CLUSTER_HIGH',
  'CLUSTER_LOW',
  // Only tells /admin whether to expect reports from the optional WhatsApp bot.
  'ENABLE_WA_BOT',
];
/** API keys copied from .env.local when set there (stored encrypted). */
const API_KEYS = ['GEMINI_API_KEY', 'OPENAI_API_KEY'];

type Kind = 'String' | 'SecureString';
const token = () => randomBytes(32).toString('base64url');

/** Creates a parameter once (never overwrites, never prints the value). */
async function ensureParameter(
  name: string,
  make: () => string,
  kind: Kind,
  description: string,
): Promise<'created' | 'exists'> {
  try {
    await ssm.send(new GetParameterCommand({ Name: name }));
    return 'exists';
  } catch (err) {
    if (!(err instanceof ParameterNotFound)) throw err;
  }
  await ssm.send(
    new PutParameterCommand({
      Name: name,
      Value: make(),
      Type: kind,
      Description: description,
      Tags: TAGS,
    }),
  );
  return 'created';
}

export function ensureDbPassword(): Promise<'created' | 'exists'> {
  // RDS rejects / @ " and spaces; letters and digits also keep the URL simple.
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const make = () => Array.from({ length: 40 }, () => abc[randomInt(abc.length)]).join('');
  return ensureParameter(
    DB_PASSWORD_PARAMETER,
    make,
    'SecureString',
    'TechPulse RDS master password',
  );
}

/** A String, not a SecureString: CloudFormation resolves it into CloudFront's origin header. */
export function ensureOriginSecret(): Promise<'created' | 'exists'> {
  return ensureParameter(
    ORIGIN_SECRET_PARAMETER,
    token,
    'String',
    'TechPulse CloudFront origin secret',
  );
}

async function currentValues(): Promise<Map<string, string>> {
  const values = new Map<string, string>();
  let NextToken: string | undefined;
  do {
    const res = await ssm.send(
      new GetParametersByPathCommand({
        Path: SSM_PREFIX.replace(/\/$/, ''),
        WithDecryption: true,
        NextToken,
      }),
    );
    for (const p of res.Parameters ?? []) {
      if (p.Name && p.Value !== undefined) values.set(p.Name.slice(SSM_PREFIX.length), p.Value);
    }
    NextToken = res.NextToken;
  } while (NextToken);
  return values;
}

/**
 * A short hash of the names and versions (never the values) of every /techpulse/prod/
 * parameter. The deploys hand it to the functions as CONFIG_VERSION: they read SSM only
 * when a container starts, so a changed configuration restarts them, and an unchanged one
 * leaves the stack as it is.
 */
export async function configVersion(): Promise<string> {
  const versions: string[] = [];
  let NextToken: string | undefined;
  do {
    const res = await ssm.send(
      new GetParametersByPathCommand({ Path: SSM_PREFIX.replace(/\/$/, ''), NextToken }),
    );
    for (const p of res.Parameters ?? []) versions.push(`${p.Name}@${p.Version}`);
    NextToken = res.NextToken;
  } while (NextToken);
  return createHash('sha256').update(versions.sort().join('\n')).digest('hex').slice(0, 12);
}

async function databaseUrl(): Promise<string | null> {
  const base = stackOutputs(STACKS.base);
  if (!base?.DbEndpoint) return null;
  const res = await ssm.send(
    new GetParameterCommand({ Name: DB_PASSWORD_PARAMETER, WithDecryption: true }),
  );
  const password = res.Parameter?.Value;
  if (!password) return null;
  const user = base.DbUser ?? 'techpulse';
  const db = base.DbName ?? 'techpulse';
  return `postgres://${user}:${encodeURIComponent(password)}@${base.DbEndpoint}:${base.DbPort ?? 5432}/${db}`;
}

export async function pushSecrets(): Promise<{ changed: string[] }> {
  const current = await currentValues();
  const desired = new Map<string, { value: string; kind: Kind; source: string }>();
  const want = (name: string, value: string | undefined, kind: Kind, source: string) => {
    if (value) desired.set(name, { value, kind, source });
  };

  for (const name of SETTINGS) want(name, process.env[name] || undefined, 'String', '.env.local');
  for (const name of API_KEYS)
    want(name, process.env[name] || undefined, 'SecureString', '.env.local');
  if (process.env.BLUESKY_HANDLE && process.env.BLUESKY_APP_PASSWORD) {
    want('BLUESKY_HANDLE', process.env.BLUESKY_HANDLE, 'String', '.env.local');
    want('BLUESKY_APP_PASSWORD', process.env.BLUESKY_APP_PASSWORD, 'SecureString', '.env.local');
  }

  // Generated once for production, then kept.
  for (const name of ['ADMIN_TOKEN', 'BOT_TOKEN']) {
    want(name, current.get(name) ?? token(), 'SecureString', 'generated');
  }
  if (current.has('VAPID_PUBLIC_KEY') && current.has('VAPID_PRIVATE_KEY')) {
    want('VAPID_PUBLIC_KEY', current.get('VAPID_PUBLIC_KEY'), 'String', 'generated');
    want('VAPID_PRIVATE_KEY', current.get('VAPID_PRIVATE_KEY'), 'SecureString', 'generated');
  } else {
    const keys = generateVapidKeys();
    want('VAPID_PUBLIC_KEY', keys.publicKey, 'String', 'generated');
    want('VAPID_PRIVATE_KEY', keys.privateKey, 'SecureString', 'generated');
  }
  // From the stacks.
  const dbUrl = await databaseUrl();
  want('DATABASE_URL', dbUrl ?? undefined, 'SecureString', STACKS.base);
  want('DATABASE_URL_UNPOOLED', dbUrl ?? undefined, 'SecureString', STACKS.base);
  const siteUrl = stackOutputs(STACKS.web)?.SiteUrl;
  want('SITE_URL', siteUrl, 'String', STACKS.web);
  // Push services want a contact: the site's about page (no personal e-mail needed).
  want('VAPID_SUBJECT', siteUrl ? `${siteUrl}/about` : undefined, 'String', STACKS.web);

  const changed: string[] = [];
  const rows: string[] = [];
  for (const [name, { value, kind, source }] of [...desired].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const before = current.get(name);
    let status = 'unchanged';
    if (before !== value) {
      await ssm.send(
        new PutParameterCommand({
          Name: `${SSM_PREFIX}${name}`,
          Value: value,
          Type: kind,
          Overwrite: before !== undefined,
          ...(before === undefined ? { Tags: TAGS } : {}),
        }),
      );
      status = before === undefined ? 'created' : 'updated';
      changed.push(name);
    }
    rows.push(`  ${name.padEnd(24)} ${kind.padEnd(13)} ${status.padEnd(10)} (${source})`);
  }
  console.log(`SSM ${SSM_PREFIX}* (${REGION}):\n${rows.join('\n')}`);
  const missing = ['DATABASE_URL', 'SITE_URL', 'GEMINI_API_KEY'].filter((n) => !desired.has(n));
  if (missing.length) console.log(`  not set yet: ${missing.join(', ')}`);
  return { changed };
}

// Run directly (`pnpm aws:secrets`), not when imported by aws-deploy.ts.
if (process.argv[1] && /aws-secrets\.ts$/.test(process.argv[1])) {
  console.log(`DB master password: ${await ensureDbPassword()}`);
  console.log(`CloudFront origin secret: ${await ensureOriginSecret()}`);
  const { changed } = await pushSecrets();
  if (changed.length)
    console.log(
      '\nThe functions read SSM when they start: run pnpm deploy:web and pnpm deploy:jobs to restart them with the new values.',
    );
}
