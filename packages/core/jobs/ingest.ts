import { createHash } from 'node:crypto';
import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { articles, sources, sourceRuns, type NewArticle, type Source } from '../db/schema';
import {
  canonicalizeUrl,
  isShortener,
  outletDomain,
  resolveShortUrl,
} from '../pipeline/canonicalize';
import type { Engagement, SourceRunStatus } from '../shared/domain';
import { isNightCadence, istDateString, startOfZonedDay } from '../shared/time';
import { FETCHERS, isAggregatorSource } from '../sources/registry';
import { OUTLET_NAMES, SOURCES } from '../sources/sources.config';
import type { FetchedItem } from '../sources/types';
import { mapLimit } from '../util/concurrency';
import { errorSummary, NotFoundError } from '../util/errors';
import { getLogger } from '../util/logger';

/** After this many consecutive failures a source is disabled (SPEC §3.3). */
export const MAX_CONSECUTIVE_FAILURES = 5;
const FETCH_TIMEOUT_MS = 90_000;
const NIGHT_MIN_INTERVAL_MINUTES = 60;

export interface IngestSourceResult {
  sourceId: number;
  slug: string;
  name: string;
  status: SourceRunStatus;
  itemsFound: number;
  itemsNew: number;
  itemsUpdated: number;
  newArticleIds: number[];
  durationMs: number;
  error?: string;
  warnings?: string[];
  disabled?: boolean;
}

interface PreparedItem {
  item: FetchedItem;
  url: string;
  canonical: string;
  outlet: string;
  outletDomain: string | null;
}

// ── outlet names ──────────────────────────────────────────────────────────────

const DOMAIN_OUTLETS: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const def of SOURCES) {
    if (def.type !== 'rss' && def.type !== 'scrape_list') continue;
    const domain = outletDomain(def.homepage ?? def.url);
    if (domain && !map.has(domain)) map.set(domain, OUTLET_NAMES[def.id] ?? def.name);
  }
  map.set('openai.com', 'OpenAI');
  map.set('anthropic.com', 'Anthropic');
  map.set('deepmind.google', 'Google DeepMind');
  map.set('blog.google', 'Google');
  map.set('github.com', 'GitHub');
  map.set('arxiv.org', 'arXiv');
  map.set('huggingface.co', 'Hugging Face');
  map.set('youtube.com', 'YouTube');
  map.set('x.com', 'X');
  return map;
})();

export function outletNameForDomain(domain: string | null | undefined): string | undefined {
  if (!domain) return undefined;
  if (DOMAIN_OUTLETS.has(domain)) return DOMAIN_OUTLETS.get(domain);
  // feeds.arstechnica.com → arstechnica.com etc.
  const parent = domain.split('.').slice(-2).join('.');
  return DOMAIN_OUTLETS.get(parent);
}

// ── preparation ───────────────────────────────────────────────────────────────

function compilePatterns(source: Source): RegExp[] {
  const raw = source.config.skipTitlePatterns;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => {
    try {
      return [new RegExp(String(p), 'i')];
    } catch {
      return [];
    }
  });
}

export async function prepareItems(source: Source, items: FetchedItem[]): Promise<PreparedItem[]> {
  const aggregator = isAggregatorSource(source);
  const skip = compilePatterns(source);
  const sourceOutlet =
    typeof source.config.outlet === 'string' ? source.config.outlet : source.name;
  const seen = new Set<string>();
  const out: PreparedItem[] = [];

  for (const item of items) {
    if (!item.title || !item.url) continue;
    if (skip.some((re) => re.test(item.title))) continue;
    const url = isShortener(item.url) ? await resolveShortUrl(item.url) : item.url;
    const canonical = canonicalizeUrl(url);
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    const domain = item.outletDomain ?? outletDomain(url) ?? null;
    const outlet =
      item.outlet ??
      (aggregator ? (outletNameForDomain(domain) ?? domain ?? source.name) : sourceOutlet);
    out.push({ item, url, canonical, outlet, outletDomain: domain });
  }
  // Engagement-only items don't count against the per-run cap.
  const creatable = out.filter((p) => !p.item.onlyIfExists).slice(0, source.maxItemsPerRun);
  const engagementOnly = out.filter((p) => p.item.onlyIfExists);
  return [...creatable, ...engagementOnly];
}

// ── upsert ────────────────────────────────────────────────────────────────────

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

function sameEngagement(a: Engagement, b: Engagement): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function remainingToday(source: Source, now: Date): Promise<number> {
  const maxPerDay =
    typeof source.config.maxPerDay === 'number' ? source.config.maxPerDay : undefined;
  if (maxPerDay === undefined) return Number.POSITIVE_INFINITY;
  const dayStart = startOfZonedDay(istDateString(now));
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(articles)
    .where(and(eq(articles.sourceId, source.id), gte(articles.fetchedAt, dayStart)));
  return Math.max(0, maxPerDay - (row?.n ?? 0));
}

export async function upsertArticles(
  source: Source,
  prepared: PreparedItem[],
  now: Date,
): Promise<{ newIds: number[]; updated: number }> {
  if (prepared.length === 0) return { newIds: [], updated: 0 };
  const db = getDb();
  const thisIsAggregator = isAggregatorSource(source);

  const existing = await db
    .select({
      id: articles.id,
      canonicalUrl: articles.canonicalUrl,
      engagement: articles.engagement,
      contentText: articles.contentText,
      excerpt: articles.excerpt,
      author: articles.author,
      imageUrl: articles.imageUrl,
      publishedAt: articles.publishedAt,
      sourceType: sources.type,
      sourceConfig: sources.config,
    })
    .from(articles)
    .innerJoin(sources, eq(articles.sourceId, sources.id))
    .where(
      inArray(
        articles.canonicalUrl,
        prepared.map((p) => p.canonical),
      ),
    );
  const byCanonical = new Map(existing.map((e) => [e.canonicalUrl, e]));

  let budget = await remainingToday(source, now);
  const inserts: NewArticle[] = [];
  let updated = 0;

  for (const p of prepared) {
    const ex = byCanonical.get(p.canonical);
    if (!ex) {
      if (p.item.onlyIfExists || budget <= 0) continue;
      budget--;
      const contentText = p.item.contentText?.trim() || null;
      inserts.push({
        sourceId: source.id,
        url: p.url,
        canonicalUrl: p.canonical,
        title: p.item.title,
        excerpt: p.item.excerpt ?? null,
        author: p.item.author ?? null,
        imageUrl: p.item.imageUrl ?? null,
        publishedAt: p.item.publishedAt ?? now, // undated items (e.g. trending repos): first seen
        fetchedAt: now,
        contentText,
        contentStatus: contentText ? 'ok' : p.item.noExtract ? 'blocked' : 'pending',
        contentHash: contentText ? sha1(contentText) : null,
        engagement: p.item.engagement ?? {},
        lang: p.item.lang ?? null,
        outlet: p.outlet,
        outletDomain: p.outletDomain,
      });
      continue;
    }

    const merged: Engagement = { ...ex.engagement, ...p.item.engagement };
    const existingIsAggregator = isAggregatorSource({
      type: ex.sourceType,
      config: ex.sourceConfig,
    });
    if (existingIsAggregator && !thisIsAggregator) {
      // A publisher now covers a link we first saw on HN/Bluesky: the publisher's
      // metadata and source win; engagement is kept and merged.
      const contentText = p.item.contentText?.trim() || ex.contentText;
      await db
        .update(articles)
        .set({
          sourceId: source.id,
          url: p.url,
          title: p.item.title,
          excerpt: p.item.excerpt ?? ex.excerpt,
          author: p.item.author ?? ex.author,
          imageUrl: p.item.imageUrl ?? ex.imageUrl,
          publishedAt: p.item.publishedAt ?? ex.publishedAt,
          outlet: p.outlet,
          outletDomain: p.outletDomain,
          engagement: merged,
          ...(p.item.contentText
            ? { contentText, contentStatus: 'ok' as const, contentHash: sha1(contentText!) }
            : {}),
        })
        .where(eq(articles.id, ex.id));
      updated++;
    } else if (!sameEngagement(ex.engagement, merged)) {
      await db.update(articles).set({ engagement: merged }).where(eq(articles.id, ex.id));
      updated++;
    }
  }

  const newIds: number[] = [];
  if (inserts.length > 0) {
    const rows = await db
      .insert(articles)
      .values(inserts)
      .onConflictDoNothing({ target: articles.canonicalUrl })
      .returning({ id: articles.id });
    newIds.push(...rows.map((r) => r.id));
  }
  return { newIds, updated };
}

// ── per-source run ────────────────────────────────────────────────────────────

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function runIngestSource(
  sourceId: number,
  opts: { now?: Date } = {},
): Promise<IngestSourceResult> {
  const db = getDb();
  const [source] = await db.select().from(sources).where(eq(sources.id, sourceId));
  if (!source) throw new NotFoundError(`source ${sourceId} not found`);
  const now = opts.now ?? new Date();
  const started = Date.now();
  const log = getLogger('ingest', { source: source.slug });
  const [run] = await db
    .insert(sourceRuns)
    .values({ sourceId, status: 'running', startedAt: now })
    .returning({ id: sourceRuns.id });

  const base = { sourceId, slug: source.slug, name: source.name };
  const finishRun = (status: SourceRunStatus, found: number, created: number, error?: string) =>
    db
      .update(sourceRuns)
      .set({
        status,
        finishedAt: new Date(),
        itemsFound: found,
        itemsNew: created,
        durationMs: Date.now() - started,
        error: error ?? null,
      })
      .where(eq(sourceRuns.id, run!.id));

  try {
    const result = await withTimeout(
      FETCHERS[source.type]({ source, now, log }),
      FETCH_TIMEOUT_MS,
      source.slug,
    );

    if (result.skipped) {
      await finishRun('skipped', 0, 0, result.skipped);
      await db
        .update(sources)
        .set({
          lastFetchedAt: now,
          lastStatus: 'skipped',
          lastError: result.skipped,
          updatedAt: now,
        })
        .where(eq(sources.id, sourceId));
      return {
        ...base,
        status: 'skipped',
        itemsFound: 0,
        itemsNew: 0,
        itemsUpdated: 0,
        newArticleIds: [],
        durationMs: Date.now() - started,
        warnings: [result.skipped],
      };
    }

    let status: SourceRunStatus = 'ok';
    let newIds: number[] = [];
    let updatedCount = 0;
    if (result.notModified) {
      status = 'not_modified';
    } else {
      const prepared = await prepareItems(source, result.items);
      const res = await upsertArticles(source, prepared, now);
      newIds = res.newIds;
      updatedCount = res.updated;
      if (result.items.length === 0) status = 'empty';
    }

    await finishRun(status, result.items.length, newIds.length);
    await db
      .update(sources)
      .set({
        lastFetchedAt: now,
        lastStatus: status,
        lastError: null,
        lastItemCount: result.items.length,
        consecutiveFailures: 0,
        etag: result.etag ?? source.etag,
        lastModified: result.lastModified ?? source.lastModified,
        updatedAt: now,
      })
      .where(eq(sources.id, sourceId));
    log.info(
      { status, found: result.items.length, new: newIds.length, updated: updatedCount },
      'source fetched',
    );
    return {
      ...base,
      status,
      itemsFound: result.items.length,
      itemsNew: newIds.length,
      itemsUpdated: updatedCount,
      newArticleIds: newIds,
      durationMs: Date.now() - started,
      warnings: result.warnings,
    };
  } catch (err) {
    const message = errorSummary(err);
    const failures = source.consecutiveFailures + 1;
    const disable = failures >= MAX_CONSECUTIVE_FAILURES;
    await finishRun('error', 0, 0, message);
    await db
      .update(sources)
      .set({
        lastFetchedAt: now,
        lastStatus: 'error',
        lastError: message,
        consecutiveFailures: failures,
        ...(disable
          ? {
              enabled: false,
              disabledReason: `Auto-disabled after ${failures} consecutive failures: ${message}`,
            }
          : {}),
        updatedAt: now,
      })
      .where(eq(sources.id, sourceId));
    log.warn({ err: message, failures, disabled: disable }, 'source fetch failed');
    return {
      ...base,
      status: 'error',
      itemsFound: 0,
      itemsNew: 0,
      itemsUpdated: 0,
      newArticleIds: [],
      durationMs: Date.now() - started,
      error: message,
      disabled: disable,
    };
  }
}

// ── scheduling ────────────────────────────────────────────────────────────────

/**
 * Enabled sources whose interval has elapsed (≥60 min between 00:00–07:00 IST). 2-min slack.
 * `force` (admin "Run ingest now"): every enabled source.
 */
export async function selectDueSources(
  now: Date = new Date(),
  opts: { force?: boolean } = {},
): Promise<Source[]> {
  if (opts.force) {
    return getDb()
      .select()
      .from(sources)
      .where(eq(sources.enabled, true))
      .orderBy(sources.lastFetchedAt);
  }
  const nightFloor = isNightCadence(now) ? NIGHT_MIN_INTERVAL_MINUTES : 0;
  return getDb()
    .select()
    .from(sources)
    .where(
      and(
        eq(sources.enabled, true),
        or(
          isNull(sources.lastFetchedAt),
          lte(
            sources.lastFetchedAt,
            sql`${now.toISOString()}::timestamptz - make_interval(mins => greatest(${sources.fetchEveryMinutes}, ${nightFloor}) - 2)`,
          ),
        ),
      ),
    )
    .orderBy(sources.lastFetchedAt);
}

export interface IngestAllResult {
  results: IngestSourceResult[];
  newArticleIds: number[];
}

/** Runs sources in-process (ingest:once, admin "Run ingest now", local jobs). */
export async function runIngestAll(
  opts: { slugs?: string[]; force?: boolean; concurrency?: number; now?: Date } = {},
): Promise<IngestAllResult> {
  const now = opts.now ?? new Date();
  const db = getDb();
  let list: Source[];
  if (opts.slugs?.length) {
    list = await db.select().from(sources).where(inArray(sources.slug, opts.slugs));
  } else if (opts.force) {
    list = await db.select().from(sources).where(eq(sources.enabled, true));
  } else {
    list = await selectDueSources(now);
  }
  const results = await mapLimit(list, opts.concurrency ?? 4, (s) =>
    runIngestSource(s.id, { now }),
  );
  return { results, newArticleIds: results.flatMap((r) => r.newArticleIds) };
}

/** Compact run stats for `job_runs.stats` and logs (no per-article ids). */
export function summarizeIngest(results: IngestSourceResult[]) {
  const count = (status: SourceRunStatus) => results.filter((r) => r.status === status).length;
  const sum = (key: 'itemsFound' | 'itemsNew' | 'itemsUpdated') =>
    results.reduce((n, r) => n + r[key], 0);
  return {
    sources: results.length,
    ok: count('ok'),
    notModified: count('not_modified'),
    empty: count('empty'),
    skipped: count('skipped'),
    errors: count('error'),
    found: sum('itemsFound'),
    new: sum('itemsNew'),
    updated: sum('itemsUpdated'),
    failed: results.filter((r) => r.status === 'error').map((r) => r.slug),
    disabled: results.filter((r) => r.disabled).map((r) => r.slug),
  };
}
