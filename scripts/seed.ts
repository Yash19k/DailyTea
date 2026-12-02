/**
 * `pnpm seed [--sync]` — inserts sources from sources.config.ts that aren't in the DB yet.
 * --sync also refreshes name/type/url/homepage/category/config of existing rows
 * (never weight, enabled, cadence or caps, which admin owns).
 */
import './_env';
import { closeDb } from '@techpulse/core/db';
import { seedSources } from '@techpulse/core/sources';
import { hasFlag } from './_table';

try {
  const res = await seedSources({ sync: hasFlag('sync') });
  console.log(`✔ sources seeded: ${res.inserted} inserted, ${res.updated} updated`);
} finally {
  await closeDb();
}
