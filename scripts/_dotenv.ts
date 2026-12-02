import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@techpulse/core/util';

/**
 * Sets KEY=value lines in the repo-root .env.local. Existing non-empty values are kept
 * unless `force` is set. Returns which keys were written and which were kept.
 */
export function setEnvLocalValues(
  values: Record<string, string>,
  opts: { force?: boolean } = {},
): { written: string[]; kept: string[]; file: string } {
  const root = findRepoRoot() ?? process.cwd();
  const file = join(root, '.env.local');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const written: string[] = [];
  const kept: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const idx = lines.findIndex((l) => l.startsWith(`${key}=`));
    if (idx === -1) {
      lines.push(`${key}=${value}`);
      written.push(key);
      continue;
    }
    const current = lines[idx]!.slice(key.length + 1)
      .replace(/\s+#.*$/, '')
      .trim();
    if (current && !opts.force) {
      kept.push(key);
      continue;
    }
    lines[idx] = `${key}=${value}`;
    written.push(key);
  }
  writeFileSync(file, lines.join('\n'));
  return { written, kept, file };
}
