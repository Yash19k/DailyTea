import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { sources } from '../db/schema';
import { seedConfigFor, SOURCES } from './sources.config';

/**
 * Seeds `sources` from sources.config.ts. Default: insert missing sources only (the DB
 * is the source of truth once seeded; admin edits weight/enabled at runtime).
 * `sync: true` also refreshes name/type/url/homepage/category/config of existing rows,
 * but never weight, enabled, cadence or caps.
 */
export async function seedSources(
  opts: { sync?: boolean } = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb();
  let inserted = 0;
  let updated = 0;
  for (const def of SOURCES) {
    const values = {
      slug: def.id,
      name: def.name,
      type: def.type,
      url: def.url,
      homepage: def.homepage ?? null,
      defaultCategory: def.defaultCategory,
      weight: def.weight,
      enabled: def.enabled,
      fetchEveryMinutes: def.fetchEveryMinutes,
      maxItemsPerRun: def.maxItemsPerRun,
      config: seedConfigFor(def),
    };
    if (opts.sync) {
      const res = await db
        .insert(sources)
        .values(values)
        .onConflictDoUpdate({
          target: sources.slug,
          set: {
            name: values.name,
            type: values.type,
            url: values.url,
            homepage: values.homepage,
            defaultCategory: values.defaultCategory,
            config: values.config,
            updatedAt: sql`now()`,
          },
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` });
      if (res[0]?.inserted) inserted++;
      else updated++;
    } else {
      const res = await db
        .insert(sources)
        .values(values)
        .onConflictDoNothing()
        .returning({ id: sources.id });
      if (res.length > 0) inserted++;
    }
  }
  return { inserted, updated };
}
