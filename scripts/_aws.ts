/** Shared helpers for the AWS scripts (deploy, secrets, prod). Uses the local AWS CLI login. */
import { execFileSync, spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@techpulse/core/util';

export const REGION = process.env.AWS_REGION || 'ap-south-1';
export const STACKS = {
  base: 'techpulse-base',
  jobs: 'techpulse-jobs',
  web: 'techpulse-web',
} as const;
export const SSM_PREFIX = '/techpulse/prod/';
export const DB_PASSWORD_PARAMETER = '/techpulse/db/MASTER_PASSWORD';
export const ORIGIN_SECRET_PARAMETER = '/techpulse/web/ORIGIN_VERIFY_SECRET';
export const ROOT = findRepoRoot() ?? process.cwd();

/** Runs the AWS CLI and parses its JSON output. Never pass secrets as arguments. */
export function awsJson<T>(args: string[]): T {
  const out = execFileSync('aws', [...args, '--region', REGION, '--output', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return (out.trim() ? JSON.parse(out) : null) as T;
}

/** Quotes an argument for cmd.exe unless it is plainly safe. */
function cmdQuote(arg: string): string {
  return /^[\w@+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

/**
 * spawnSync that also starts .cmd files (pnpm, sam) on Windows. Those need a shell, and with
 * `shell` Node ≥ 24 deprecates an argument array (DEP0190: joined unquoted), so on Windows this
 * builds one quoted command line. `cmd` itself is used as given (pre-quote paths with spaces).
 */
export function spawnCommand(cmd: string, args: string[], opts: SpawnSyncOptions = {}) {
  if (process.platform !== 'win32') return spawnSync(cmd, args, opts);
  return spawnSync([cmd, ...args.map(cmdQuote)].join(' '), { ...opts, shell: true });
}

/** Runs a command with inherited output; exits the script if it fails. */
export function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) {
  console.log(`\n$ ${[cmd, ...args].join(' ')}`);
  const res = spawnCommand(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...opts.env },
  });
  if (res.status !== 0) {
    console.error(`✖ ${cmd} exited with ${res.status ?? res.signal}`);
    process.exit(res.status ?? 1);
  }
}

/** The SAM CLI: on PATH, or its default Windows install location. */
export function samCommand(): string {
  const probe = spawnCommand('sam', ['--version'], { stdio: 'ignore' });
  if (probe.status === 0) return 'sam';
  const win = 'C:\\Program Files\\Amazon\\AWSSAMCLI\\bin\\sam.cmd';
  if (process.platform === 'win32' && existsSync(win)) return `"${win}"`;
  console.error(
    'SAM CLI not found: install it (>= 1.173) from https://docs.aws.amazon.com/serverless-application-model/',
  );
  process.exit(1);
}

/** A stack's outputs, or null when the stack doesn't exist. */
export function stackOutputs(stack: string): Record<string, string> | null {
  try {
    const outputs = awsJson<{ OutputKey: string; OutputValue: string }[] | null>([
      'cloudformation',
      'describe-stacks',
      '--stack-name',
      stack,
      '--query',
      'Stacks[0].Outputs',
    ]);
    return Object.fromEntries((outputs ?? []).map((o) => [o.OutputKey, o.OutputValue]));
  } catch (err) {
    if (String((err as { stderr?: unknown }).stderr ?? err).includes('does not exist')) return null;
    throw err;
  }
}

export function defaultVpcId(): string {
  const ids = awsJson<string[]>([
    'ec2',
    'describe-vpcs',
    '--filters',
    'Name=is-default,Values=true',
    '--query',
    'Vpcs[].VpcId',
  ]);
  if (!ids[0])
    throw new Error('This region has no default VPC; pass VpcId to the base stack yourself.');
  return ids[0];
}

export const templatePath = (...parts: string[]) => join(ROOT, ...parts);
