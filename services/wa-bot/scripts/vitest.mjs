// Starts Vitest from the canonical path of this package. On Windows, a shell whose current
// directory has a lowercase drive letter (Git Bash: d:\…) loads Vitest's runner from d:\… while
// the tests' `import 'vitest'` resolves to D:\…: two copies, and every suite fails with
// "Cannot read properties of undefined (reading 'config')".
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = realpathSync.native(new URL('..', import.meta.url));
process.chdir(root);
await import(pathToFileURL(join(root, 'node_modules', 'vitest', 'vitest.mjs')).href);
