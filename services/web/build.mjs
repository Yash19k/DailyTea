// Builds the site for Lambda: `next build` with standalone output, then assembles dist/:
//   run.sh                      Lambda handler; Lambda Web Adapter runs it (AWS_LAMBDA_EXEC_WRAPPER)
//   apps/web/start.mjs          loads SSM parameters, then starts Next's server.js
//   apps/web/server.js, .next/  Next standalone server (+ static assets and public/)
//   node_modules/               only the files Next traced as needed at runtime
// Set SITE_URL in the environment to the production URL: statically rendered pages bake it in.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const webDir = path.join(repoRoot, 'apps/web');
const standalone = path.join(webDir, '.next/standalone');
const dist = path.join(here, 'dist');

const skipNext = process.argv.includes('--skip-next');
if (!skipNext) {
  // One command line: pnpm is a .cmd on Windows (needs a shell), and Node ≥ 24 deprecates an
  // argument array together with `shell` (DEP0190).
  const res = spawnSync('pnpm --filter @techpulse/web build', {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, NEXT_OUTPUT: 'standalone', NODE_ENV: 'production' },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}
if (!existsSync(path.join(standalone, 'apps/web/server.js'))) {
  console.error('No standalone server: build apps/web with NEXT_OUTPUT=standalone first.');
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
cpSync(standalone, dist, { recursive: true, dereference: true });
// Next leaves static assets and public/ to the deployer.
cpSync(path.join(webDir, '.next/static'), path.join(dist, 'apps/web/.next/static'), {
  recursive: true,
});
if (existsSync(path.join(webDir, 'public'))) {
  cpSync(path.join(webDir, 'public'), path.join(dist, 'apps/web/public'), { recursive: true });
}
// Never ship env files: the function reads its configuration from SSM.
for (const name of readdirSync(path.join(dist, 'apps/web'))) {
  if (name.startsWith('.env')) rmSync(path.join(dist, 'apps/web', name), { force: true });
}

await build({
  entryPoints: [path.join(here, 'src/start.ts')],
  outfile: path.join(dist, 'apps/web/start.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['./server.js'],
  banner: {
    js: "import { createRequire as __tpCreateRequire } from 'node:module'; const require = __tpCreateRequire(import.meta.url);",
  },
  legalComments: 'none',
  logLevel: 'warning',
});

// LF line endings on purpose: Lambda runs this with bash.
writeFileSync(path.join(dist, 'run.sh'), '#!/bin/bash\nexec node apps/web/start.mjs\n', {
  mode: 0o755,
});

function sizeOf(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? sizeOf(p) : statSync(p).size;
  }
  return total;
}
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
console.log(
  `web: dist ${mb(sizeOf(dist))} (node_modules ${mb(sizeOf(path.join(dist, 'node_modules')))}); ` +
    `Lambda's limit is 250 MB unzipped`,
);
