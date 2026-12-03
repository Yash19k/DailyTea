import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

/** The repo root (folder with pnpm-workspace.yaml); `next` always runs inside apps/web. */
function findRepoRoot(start: string): string {
  let dir = start;
  while (!existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
  return dir;
}

const repoRoot = findRepoRoot(process.cwd());

// Monorepo: local secrets live in <root>/.env.local; Next only reads env files from
// apps/web. (@next/env caches its first load, so it can't be pointed at the root.)
// process.loadEnvFile never overrides variables that are already set. On Amplify the
// build writes runtime variables into apps/web/.env.production instead (amplify.yml).
if (repoRoot !== process.cwd()) {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(repoRoot, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `pnpm lint` checks the whole repo with the flat config at the root; next build's own
  // lint pass runs from apps/web and can't resolve that config's Next.js settings.
  eslint: { ignoreDuringBuilds: true },
  // packages/core ships TypeScript source.
  transpilePackages: ['@techpulse/core'],
  // Node-only libraries: keep them out of the server bundle and require() them at runtime.
  serverExternalPackages: [
    'pg',
    '@neondatabase/serverless',
    'jsdom',
    'pino',
    'web-push',
    '@google/genai',
    'openai',
    '@aws-sdk/client-bedrock-runtime',
    '@aws-sdk/client-ssm',
    '@atproto/api',
    'cheerio',
  ],
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // No remote image patterns: outlet icons come through /api/favicon, which only fetches
  // icons of outlets we store (an open `**` pattern would make /_next/image a public proxy).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
