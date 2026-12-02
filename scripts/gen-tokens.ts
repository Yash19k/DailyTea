/** `pnpm gen:tokens` — prints fresh random ADMIN_TOKEN and BOT_TOKEN values (43 chars each). */
import { randomBytes } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');

console.log('# Paste into .env.local (and SSM /techpulse/prod/* for production)');
console.log(`ADMIN_TOKEN=${token()}`);
console.log(`BOT_TOKEN=${token()}`);
