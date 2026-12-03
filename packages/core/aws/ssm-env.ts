import { GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm';
import { resetEnvCache } from '../env';

/** Parameter names that become environment variables (the last path segment). */
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

let loading: Promise<string[]> | undefined;

/**
 * Loads every parameter under `prefix` (SPEC §13.3: `/techpulse/prod/<NAME>`) into
 * process.env, once per process: Lambdas call it at cold start, the web server before
 * Next.js starts. SecureStrings are decrypted. Variables that are already set win, as
 * with process.loadEnvFile. Resolves to the names it found (never the values).
 */
export function loadSsmEnv(
  prefix: string | undefined = process.env.SSM_PREFIX,
  region: string | undefined = process.env.AWS_REGION,
): Promise<string[]> {
  if (!prefix) return Promise.resolve([]);
  loading ??= fetchIntoEnv(prefix, region).catch((err: unknown) => {
    loading = undefined; // let the next invocation retry
    throw err;
  });
  return loading;
}

/** Applies parameters to an env object; exported for tests. */
export function applyParameters(
  params: { Name?: string; Value?: string }[],
  env: NodeJS.ProcessEnv,
): string[] {
  const names: string[] = [];
  for (const p of params) {
    const name = p.Name?.split('/').pop();
    if (!name || !ENV_NAME.test(name) || p.Value === undefined) continue;
    if (env[name] === undefined || env[name] === '') env[name] = p.Value;
    names.push(name);
  }
  return names;
}

async function fetchIntoEnv(prefix: string, region: string | undefined): Promise<string[]> {
  const client = new SSMClient({ region });
  const path = prefix.replace(/\/+$/, '');
  const names: string[] = [];
  try {
    let NextToken: string | undefined;
    do {
      const res = await client.send(
        new GetParametersByPathCommand({ Path: path, WithDecryption: true, NextToken }),
      );
      names.push(...applyParameters(res.Parameters ?? [], process.env));
      NextToken = res.NextToken;
    } while (NextToken);
  } finally {
    client.destroy();
  }
  resetEnvCache();
  return names;
}
