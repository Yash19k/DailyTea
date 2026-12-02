/**
 * `pnpm calibrate:clusters [--hours 72] [--min 0.70] [--max 0.90] [--limit 60] [--lexical]
 *  [--recluster]`
 * SPEC §5.4e: prints article pairs whose cosine similarity lies between --min and
 * --max (with titles, Jaccard, shared tokens/entities, the rule's verdict and whether they
 * ended up in one cluster), a similarity histogram, and the biggest clusters with their
 * outlets. Without embeddings (or with --lexical) it does the same for title Jaccard.
 * --recluster (local DB only) first deletes every cluster and clusters all articles again
 * with the current rules and CLUSTER_HIGH / CLUSTER_LOW.
 */
import './_env';
import { closeDb, getDb } from '@techpulse/core/db';
import { getEnv } from '@techpulse/core/env';
import { processAll } from '@techpulse/core/jobs';
import {
  clusterThresholds,
  extractEntities,
  jaccard,
  lexicalSignals,
  matchRule,
  titleTokens,
  type LexicalSignals,
} from '@techpulse/core/pipeline';
import { sql } from 'drizzle-orm';
import { assertLocalDatabase } from './_local';
import { argValue, hasFlag, printTable } from './_table';

const hours = Number(argValue('hours') ?? 72);
const min = Number(argValue('min') ?? 0.7);
const max = Number(argValue('max') ?? 0.9);
const limit = Number(argValue('limit') ?? 60);
const t = clusterThresholds();

interface Pair {
  a: string;
  b: string;
  sim: number | null;
  signals: LexicalSignals;
  same: boolean;
}

/** Pairwise view of the pipeline rule: B is treated as a one-article cluster. */
function pair(
  a: { title: string; excerpt: string | null },
  b: { title: string; excerpt: string | null },
  sim: number | null,
  same: boolean,
): Pair {
  const signals = lexicalSignals(a, {
    titles: [b.title],
    entities: extractEntities(`${b.title}\n${b.excerpt ?? ''}`),
  });
  return { a: a.title, b: b.title, sim, signals, same };
}

const verdict = (p: Pair) => {
  const rule = matchRule(p.signals, p.sim, t);
  if (rule === 'semantic') return 'join';
  if (rule) return rule === 'lexical' ? 'join (lex)' : 'join (sem+lex)';
  return p.signals.entityConflict ? 'split (≠ent)' : 'split';
};

function printPairs(pairs: Pair[], label: string) {
  console.log(`\n── ${label} ─────────────────────────────────────────────`);
  printTable(
    ['SIM', 'JAC', 'TOK', 'ENT', 'RULE', 'SAME', 'TITLE A', 'TITLE B'],
    pairs.map((p) => [
      p.sim === null ? '-' : p.sim.toFixed(3),
      p.signals.jaccard.toFixed(2),
      p.signals.sharedTokens,
      p.signals.sharedEntities,
      verdict(p),
      p.same ? 'yes' : '',
      p.a,
      p.b,
    ]),
    58,
  );
}

function histogram(
  values: Array<{ v: number; same: boolean }>,
  from: number,
  to: number,
  step: number,
) {
  console.log(`\n── histogram (pairs per bucket; share already in one cluster) ──`);
  for (let lo = from; lo < to - 1e-9; lo += step) {
    const inBucket = values.filter((x) => x.v >= lo && x.v < lo + step);
    const same = inBucket.filter((x) => x.same).length;
    const bar = '█'.repeat(Math.min(50, Math.ceil(inBucket.length / 2)));
    console.log(
      `${lo.toFixed(2)}–${(lo + step).toFixed(2)}  ${String(inBucket.length).padStart(5)}  ${inBucket.length ? `${Math.round((same / inBucket.length) * 100)}% same`.padEnd(9) : ''.padEnd(9)} ${bar}`,
    );
  }
}

try {
  const db = getDb();
  if (hasFlag('recluster')) {
    // Local tuning loop: change thresholds/rules, wipe clusters, re-run clustering.
    // Extraction results and embeddings are kept, so only clustering runs again.
    assertLocalDatabase(getEnv().DATABASE_URL, 're-cluster');
    await db.execute(sql`delete from clusters`);
    await db.execute(sql`update articles set processed_at = null, process_attempts = 0`);
    const started = Date.now();
    const s = await processAll();
    console.log(
      `re-clustered ${s.articles} articles in ${((Date.now() - started) / 1000).toFixed(1)}s: ${s.created} clusters, ${s.joined} joins, ${s.failed} failed`,
    );
  }
  const [{ n } = { n: 0 }] = (
    await db.execute<{ n: number }>(sql`
      select count(*)::int as n from articles
      where embedding is not null and fetched_at > now() - make_interval(hours => ${hours})`)
  ).rows;
  console.log(
    `thresholds: HIGH=${t.high} LOW=${t.low} · window ${hours}h · ${n} embedded articles`,
  );

  if (n > 1 && !hasFlag('lexical')) {
    const { rows } = await db.execute<{
      a: string;
      b: string;
      sim: number;
      same: boolean;
      ea: string | null;
      eb: string | null;
    }>(sql`
      with a as (
        select id, title, excerpt, cluster_id, embedding from articles
        where embedding is not null and fetched_at > now() - make_interval(hours => ${hours})
      )
      select x.title as a, y.title as b, 1 - (x.embedding <=> y.embedding) as sim,
             coalesce(x.cluster_id = y.cluster_id, false) as same, x.excerpt as ea, y.excerpt as eb
      from a x join a y on x.id < y.id
      where 1 - (x.embedding <=> y.embedding) >= ${min - 0.1}`);
    const pairs: Pair[] = rows.map((r) =>
      pair({ title: r.a, excerpt: r.ea }, { title: r.b, excerpt: r.eb }, Number(r.sim), r.same),
    );
    histogram(
      pairs.map((p) => ({ v: p.sim!, same: p.same })),
      Math.max(0, min - 0.1),
      1.0,
      0.02,
    );
    const band = pairs
      .filter((p) => p.sim! >= min && p.sim! <= max)
      .sort((x, y) => y.sim! - x.sim!);
    // Spread the sample across the band instead of only showing the top.
    const step = Math.max(1, Math.floor(band.length / limit));
    printPairs(
      band.filter((_, i) => i % step === 0).slice(0, limit),
      `pairs with ${min} ≤ sim ≤ ${max} (${band.length} total)`,
    );
  } else {
    const { rows } = await db.execute<{
      id: number;
      title: string;
      excerpt: string | null;
      cluster_id: string | null;
    }>(sql`
      select id, title, excerpt, cluster_id::text as cluster_id from articles
      where fetched_at > now() - make_interval(hours => ${hours})`);
    const toks = rows.map((r) => titleTokens(r.title));
    const pairs: Pair[] = [];
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        if (jaccard(toks[i]!, toks[j]!) < 0.2) continue;
        const same = !!rows[i]!.cluster_id && rows[i]!.cluster_id === rows[j]!.cluster_id;
        pairs.push(pair(rows[i]!, rows[j]!, null, same));
      }
    }
    histogram(
      pairs.map((p) => ({ v: p.signals.jaccard, same: p.same })),
      0.2,
      1.0,
      0.05,
    );
    const band = pairs
      .filter((p) => p.signals.jaccard >= 0.25 && p.signals.jaccard <= 0.65)
      .sort((x, y) => y.signals.jaccard - x.signals.jaccard);
    const step = Math.max(1, Math.floor(band.length / limit));
    printPairs(
      band.filter((_, i) => i % step === 0).slice(0, limit),
      `lexical pairs with 0.25 ≤ Jaccard ≤ 0.65 (${band.length} total)`,
    );
  }

  const { rows: biggest } = await db.execute<{
    title: string;
    source_count: number;
    article_count: number;
    outlets: string;
  }>(sql`
    select c.title, c.source_count, c.article_count,
      (select string_agg(distinct coalesce(a.outlet, a.outlet_domain), ', ') from articles a where a.cluster_id = c.id) as outlets
    from clusters c where c.last_updated_at > now() - make_interval(hours => ${hours})
    order by c.source_count desc, c.article_count desc limit 15`);
  console.log('\n── biggest clusters ───────────────────────────────────────────');
  printTable(
    ['SRC', 'ART', 'TITLE', 'OUTLETS'],
    biggest.map((c) => [c.source_count, c.article_count, c.title, c.outlets]),
    70,
  );
} finally {
  await closeDb();
}
