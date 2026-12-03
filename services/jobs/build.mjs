// Bundles the Lambda handlers into dist/ for `sam deploy` (CodeUri: dist/).
// esbuild inlines @techpulse/core and its dependencies. jsdom stays external (it loads
// files by path at runtime), so its installed package and dependencies are copied into
// dist/node_modules from the workspace's node_modules: the lockfile's versions, no network.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const dist = path.join(here, 'dist');

/** Packages loaded from node_modules at runtime instead of being bundled. */
const COPIED = ['jsdom'];
/** Optional native add-ons that are never installed. */
const NEVER = ['pg-native', 'canvas', 'bufferutil', 'utf-8-validate'];

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const result = await build({
  entryPoints: [path.join(here, 'src/index.ts')],
  outfile: path.join(dist, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: [...COPIED, ...NEVER],
  // CommonJS dependencies inside an ES module bundle still call require() and use __dirname.
  banner: {
    js: [
      "import { createRequire as __tpCreateRequire } from 'node:module';",
      "import { fileURLToPath as __tpFileURLToPath } from 'node:url';",
      "import { dirname as __tpDirname } from 'node:path';",
      'const require = __tpCreateRequire(import.meta.url);',
      'const __filename = __tpFileURLToPath(import.meta.url);',
      'const __dirname = __tpDirname(__filename);',
    ].join('\n'),
  },
  keepNames: true,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});

/** Node's lookup: the nearest node_modules/<name> walking up from `fromDir`. */
function packageDir(name, fromDir) {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (path.dirname(dir) === dir) return null;
  }
}

const copied = new Set();
function copyWithDependencies(name, fromDir, optional = false) {
  const src = packageDir(name, fromDir);
  if (!src) {
    if (optional || NEVER.includes(name)) return;
    throw new Error(`Cannot find ${name} (needed from ${fromDir})`);
  }
  if (copied.has(src)) return;
  copied.add(src);
  cpSync(src, path.join(dist, path.relative(repoRoot, src)), {
    recursive: true,
    dereference: true,
  });
  const pkg = JSON.parse(readFileSync(path.join(src, 'package.json'), 'utf8'));
  for (const dep of Object.keys(pkg.dependencies ?? {})) copyWithDependencies(dep, src);
  for (const dep of Object.keys(pkg.optionalDependencies ?? {}))
    copyWithDependencies(dep, src, true);
}

const coreDir = path.join(repoRoot, 'packages/core');
for (const name of COPIED) copyWithDependencies(name, coreDir);
writeFileSync(path.join(dist, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);

// Smoke test: load the bundle and ask the scheduled handler for a job that doesn't exist.
// A working registry refuses it by name. (A lazily initialized module once left JOBS
// undefined, so every scheduled function failed while the bundle still loaded.) Without
// SSM_PREFIX the handler reads no configuration, so this needs neither AWS nor a database.
const smoke = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `const m = await import(${JSON.stringify(pathToFileURL(path.join(dist, 'index.mjs')).href)});
     const handlers = ['scheduled', 'adminRun', 'ingestDispatch', 'ingestWorker', 'processWorker'];
     const missing = handlers.filter((h) => typeof m[h] !== 'function');
     if (missing.length) throw new Error('missing handlers: ' + missing.join(', '));
     const err = await m.scheduled().then(() => null, (e) => e);
     if (!String(err?.message).includes('"__smoke__" is not a registered job')) throw err ?? new Error('no error');`,
  ],
  { stdio: 'inherit', env: { ...process.env, SSM_PREFIX: '', JOB_NAME: '__smoke__' } },
);
if (smoke.status !== 0) {
  console.error('jobs: the bundle failed its smoke test');
  process.exit(1);
}

const bundleBytes = statSync(path.join(dist, 'index.mjs')).size;
const inputs = Object.keys(result.metafile.inputs).length;
console.log(
  `jobs: dist/index.mjs ${(bundleBytes / 1e6).toFixed(1)} MB from ${inputs} files; ` +
    `${copied.size} runtime packages copied (${COPIED.join(', ')} and dependencies)`,
);
