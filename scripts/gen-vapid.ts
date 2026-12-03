/**
 * `pnpm gen:vapid [--write] [--force]` — generates a Web Push VAPID key pair.
 * Without flags it prints both keys. `--write` stores them in the root .env.local
 * (only if empty, unless --force) and prints just the public key.
 */
import { generateVapidKeys } from '@techpulse/core/push';
import { setEnvLocalValues } from './_dotenv';
import { hasFlag } from './_table';

const { publicKey, privateKey } = generateVapidKeys();

if (hasFlag('write')) {
  const res = setEnvLocalValues(
    { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey },
    { force: hasFlag('force') },
  );
  if (res.written.length === 2)
    console.log(`✔ VAPID keys written to ${res.file}\n  VAPID_PUBLIC_KEY=${publicKey}`);
  else
    console.log(`… kept existing ${res.kept.join(', ')} in ${res.file} (use --force to replace)`);
} else {
  console.log('# Paste into .env.local (production gets its own from pnpm aws:secrets)');
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
}
