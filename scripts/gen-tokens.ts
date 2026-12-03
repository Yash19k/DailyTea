/**
 * `pnpm gen:tokens [--write] [--force]` — fresh random ADMIN_TOKEN and BOT_TOKEN values
 * (43 characters each). Without flags it prints them. `--write` stores them in the root
 * .env.local (only where empty, unless --force) and prints no values.
 */
import { randomBytes } from 'node:crypto';
import { setEnvLocalValues } from './_dotenv';
import { hasFlag } from './_table';

const token = () => randomBytes(32).toString('base64url');
const values = { ADMIN_TOKEN: token(), BOT_TOKEN: token() };

if (hasFlag('write')) {
  const res = setEnvLocalValues(values, { force: hasFlag('force') });
  if (res.written.length) console.log(`✔ ${res.written.join(', ')} written to ${res.file}`);
  if (res.kept.length)
    console.log(`… kept existing ${res.kept.join(', ')} in ${res.file} (use --force to replace)`);
} else {
  console.log('# Paste into .env.local (production gets its own from pnpm aws:secrets)');
  for (const [name, value] of Object.entries(values)) console.log(`${name}=${value}`);
}
