/**
 * `pnpm sources:check [--only slug,slug] [--samples]` — fetches every source in
 * sources.config.ts live (no DB needed) and prints OK / EMPTY / SKIP / FAIL with item
 * counts. Disabled sources are skipped unless named with --only. Exits 1 if fewer than
 * 80% of non-skipped sources return items.
 */
import './_env';
import type { Source } from '@techpulse/core/db';
import { FETCHERS, seedConfigFor, SOURCES, type SourceDefinition } from '@techpulse/core/sources';
import { getLogger, mapLimit } from '@techpulse/core/util';
import { argValue, hasFlag, printTable } from './_table';

const only = argValue('only')
  ?.split(',')
  .map((s) => s.trim());
const showSamples = hasFlag('samples');
const defs = SOURCES.filter((d) => !only || only.includes(d.id));

function asRow(def: SourceDefinition, i: number): Source {
  const now = new Date();
  return {
    id: -(i + 1),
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
    etag: null,
    lastModified: null,
    lastFetchedAt: null,
    lastStatus: null,
    lastError: null,
    lastItemCount: null,
    consecutiveFailures: 0,
    disabledReason: null,
    config: seedConfigFor(def),
    createdAt: now,
    updatedAt: now,
  };
}

type Outcome = {
  def: SourceDefinition;
  status: 'OK' | 'EMPTY' | 'SKIP' | 'FAIL';
  items: number;
  ms: number;
  note: string;
  samples: string[];
};

const outcomes = await mapLimit(defs, 6, async (def, i): Promise<Outcome> => {
  const started = Date.now();
  if (!def.enabled && !only) {
    return {
      def,
      status: 'SKIP',
      items: 0,
      ms: 0,
      note: 'disabled by default (check with --only)',
      samples: [],
    };
  }
  try {
    const res = await FETCHERS[def.type]({
      source: asRow(def, i),
      now: new Date(),
      log: getLogger('check', { source: def.id }),
    });
    const ms = Date.now() - started;
    if (res.skipped) return { def, status: 'SKIP', items: 0, ms, note: res.skipped, samples: [] };
    const status = res.items.length > 0 ? 'OK' : 'EMPTY';
    const first = res.items[0];
    const note = first ? first.title : res.warnings?.join('; ') || 'no items in window';
    return {
      def,
      status,
      items: res.items.length,
      ms,
      note,
      samples: res.items.slice(0, 3).map((it) => `${it.title}  <${it.url}>`),
    };
  } catch (err) {
    return {
      def,
      status: 'FAIL',
      items: 0,
      ms: Date.now() - started,
      note: err instanceof Error ? err.message : String(err),
      samples: [],
    };
  }
});

printTable(
  ['STATUS', 'SOURCE', 'TYPE', 'ITEMS', 'MS', 'FIRST ITEM / ERROR'],
  outcomes.map((o) => [o.status, o.def.id, o.def.type, o.items, o.ms, o.note]),
  70,
);

if (showSamples) {
  for (const o of outcomes.filter((x) => x.samples.length)) {
    console.log(`\n${o.def.id}`);
    for (const s of o.samples) console.log(`  · ${s}`);
  }
}

const considered = outcomes.filter((o) => o.status !== 'SKIP');
const ok = considered.filter((o) => o.status === 'OK').length;
const pct = considered.length ? Math.round((ok / considered.length) * 100) : 0;
const totalItems = outcomes.reduce((n, o) => n + o.items, 0);
console.log(
  `\n${ok}/${considered.length} sources returned items (${pct}%), ${outcomes.length - considered.length} skipped, ${totalItems} items total.`,
);
if (pct < 80) {
  console.error('✖ fewer than 80% of sources returned items');
  process.exitCode = 1;
}
