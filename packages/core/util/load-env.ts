import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Walks up from `start` to the folder holding pnpm-workspace.yaml (the repo root). */
export function findRepoRoot(start: string = process.cwd()): string | undefined {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * Loads `.env.local` then `.env` from the repo root into process.env for scripts,
 * drizzle-kit and tests. Variables already set in the environment win
 * (process.loadEnvFile never overrides existing keys). No-op in Lambda/Amplify,
 * where config comes from SSM / the platform.
 */
export function loadLocalEnv(start?: string): string[] {
  const root = findRepoRoot(start);
  if (!root) return [];
  const loaded: string[] = [];
  for (const name of ['.env.local', '.env']) {
    const file = join(root, name);
    if (existsSync(file)) {
      process.loadEnvFile(file);
      loaded.push(file);
    }
  }
  return loaded;
}
