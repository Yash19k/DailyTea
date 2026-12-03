import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { getDb } from '../db/client';
import { generateJson, llmAvailable } from '../llm/client';
import type { ModelTier } from '../llm/types';
import {
  SUMMARY_MAX_OUTPUT_TOKENS,
  SUMMARY_SCHEMAS,
  SUMMARY_SYSTEM,
  summaryPrompt,
  toSummaryContent,
} from '../llm/prompts/summary';
import { SUMMARY_MODES, type SummaryMode } from '../shared/domain';
import type { AiSummary, SummaryBasis, SummaryView } from '../shared/summary';
import { LLMUnavailableError, NotFoundError, type LLMUnavailableReason } from '../util/errors';
import { getLogger } from '../util/logger';
import { extractiveFallback, loadSummaryInput } from './input';

/**
 * Summaries (SPEC §7): cache-first by (cluster, mode, content_version), generated with
 * LLM_MODEL_SMART when missing (LLM_MODEL_FAST when the smart model is overloaded or out
 * of quota), and the extractive "Quick excerpt" when no model can answer (no key, caps,
 * quota, outage, invalid output). Fallbacks are not stored, so the next request tries the
 * LLM again.
 */

type SummaryRow = {
  mode: string;
  content: unknown;
  model: string;
  created_at: Date | string;
};

const isMode = (m: string): m is SummaryMode => (SUMMARY_MODES as readonly string[]).includes(m);

/** Stored content is `{ basis, data }`; anything else is treated as missing. */
function toView(row: SummaryRow): AiSummary | null {
  if (!isMode(row.mode)) return null;
  const stored = row.content as { basis?: unknown; data?: unknown } | null;
  if (!stored || typeof stored !== 'object' || !stored.data || typeof stored.data !== 'object') {
    return null;
  }
  const basis: SummaryBasis = stored.basis === 'headline' ? 'headline' : 'articles';
  return {
    kind: 'ai',
    mode: row.mode,
    content: stored.data,
    basis,
    model: row.model,
    createdAt: (row.created_at instanceof Date
      ? row.created_at
      : new Date(row.created_at)
    ).toISOString(),
  } as AiSummary;
}

/** Summaries cached for the given content version (all modes, or `modes`). */
export async function cachedSummaries(
  clusterId: string,
  contentVersion: number,
  modes: readonly SummaryMode[] = SUMMARY_MODES,
): Promise<AiSummary[]> {
  const { rows } = await getDb().execute<SummaryRow>(sql`
    select mode, content, model, created_at from summaries
    where cluster_id = ${clusterId}::uuid and content_version = ${contentVersion}
      and mode in (select jsonb_array_elements_text(${JSON.stringify(modes)}::jsonb))`);
  const order = new Map(SUMMARY_MODES.map((m, i) => [m, i]));
  return rows
    .map(toView)
    .filter((v): v is AiSummary => v !== null)
    .sort((a, b) => (order.get(a.mode) ?? 0) - (order.get(b.mode) ?? 0));
}

async function contentVersionOf(clusterId: string): Promise<number | null> {
  const { rows } = await getDb().execute<{ content_version: number }>(
    sql`select content_version from clusters where id = ${clusterId}::uuid`,
  );
  return rows[0] ? Number(rows[0].content_version) : null;
}

export interface EnsureOptions {
  now?: Date;
  /** Runs right before an LLM call (cache misses only): the API's rate limit. */
  beforeGenerate?: () => Promise<void>;
}

export interface EnsureResult {
  view: SummaryView;
  /** True when this call generated (and stored) the summary. */
  generated: boolean;
  /** Why the fallback was used, when it was. */
  failure?: LLMUnavailableReason;
}

const inFlight = new Map<string, Promise<EnsureResult>>();

/** Smart-model failures that the fast model may not share (not caps or bad output). */
const MODEL_FALLBACK: ReadonlySet<LLMUnavailableReason> = new Set(['quota', 'error']);

/** The summary of a story in one mode: cached, freshly generated, or the fallback. */
export async function ensureSummary(
  clusterId: string,
  mode: SummaryMode,
  opts: EnsureOptions = {},
): Promise<EnsureResult> {
  const version = await contentVersionOf(clusterId);
  if (version === null) throw new NotFoundError('Story not found');
  const [cached] = await cachedSummaries(clusterId, version, [mode]);
  if (cached) return { view: cached, generated: false };

  const key = `${clusterId}:${mode}:${version}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const work = generate(clusterId, mode, version, opts).finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

async function generate(
  clusterId: string,
  mode: SummaryMode,
  version: number,
  opts: EnsureOptions,
): Promise<EnsureResult> {
  const now = opts.now ?? new Date();
  const input = await loadSummaryInput(clusterId);
  if (!input) throw new NotFoundError('Story not found');
  const fallback = (failure: LLMUnavailableReason): EnsureResult => ({
    view: { kind: 'excerpt', mode, text: extractiveFallback(input) },
    generated: false,
    failure,
  });
  if (!llmAvailable()) return fallback('no_provider');

  await opts.beforeGenerate?.();
  const ask = (tier: ModelTier) =>
    generateJson({
      feature: 'summary',
      tier,
      system: SUMMARY_SYSTEM,
      prompt: summaryPrompt(mode, input),
      // Each mode has its own schema; the union is narrowed again by toSummaryContent.
      schema: SUMMARY_SCHEMAS[mode] as z.ZodType<unknown>,
      maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
      now,
    });
  let reply;
  try {
    try {
      reply = await ask('smart');
    } catch (err) {
      // The smart model is overloaded or out of quota: the fast one still summarizes well.
      if (!(err instanceof LLMUnavailableError) || !MODEL_FALLBACK.has(err.reason)) throw err;
      getLogger('summaries').info(
        { clusterId, mode, reason: err.reason },
        'summary: trying the fast model',
      );
      reply = await ask('fast');
    }
  } catch (err) {
    if (err instanceof LLMUnavailableError) {
      getLogger('summaries').warn({ clusterId, mode, reason: err.reason }, 'summary fallback');
      return fallback(err.reason);
    }
    throw err;
  }

  const data = toSummaryContent(mode, reply.data as never, input);
  const { rows } = await getDb().execute<SummaryRow>(sql`
    insert into summaries (cluster_id, mode, content, model, content_version, created_at)
    values (${clusterId}::uuid, ${mode}, ${JSON.stringify({ basis: input.basis, data })}::jsonb,
            ${reply.model}, ${version}, ${now})
    on conflict (cluster_id, mode, content_version) do nothing
    returning mode, content, model, created_at`);
  // Another process may have stored it first: serve whichever won.
  const view = rows[0] ? toView(rows[0]) : (await cachedSummaries(clusterId, version, [mode]))[0];
  if (!view) throw new Error(`summary for ${clusterId}/${mode} could not be stored`);
  return { view, generated: true };
}

export async function getSummary(
  clusterId: string,
  mode: SummaryMode,
  opts: EnsureOptions = {},
): Promise<SummaryView> {
  return (await ensureSummary(clusterId, mode, opts)).view;
}

export interface PregenerateStats {
  generated: number;
  cached: number;
  failed: number;
  /** Set when the LLM stopped answering (caps, quota, no key): later items were skipped. */
  stoppedReason?: LLMUnavailableReason;
}

const STOPPING: ReadonlySet<LLMUnavailableReason> = new Set([
  'no_provider',
  'cap_reached',
  'quota',
]);

/**
 * Pre-generates summaries in order (SPEC §6.3 step 6, §7.2): the Top 5's TL;DR and WhatsApp
 * blurb, then TL;DR for the hottest stories. Cached ones cost nothing; a cap or quota error
 * stops the run.
 */
export async function pregenerateSummaries(
  plan: ReadonlyArray<{ clusterId: string; modes: readonly SummaryMode[] }>,
  opts: { now?: Date } = {},
): Promise<PregenerateStats> {
  const stats: PregenerateStats = { generated: 0, cached: 0, failed: 0 };
  const done = new Set<string>();
  for (const { clusterId, modes } of plan) {
    for (const mode of modes) {
      const key = `${clusterId}:${mode}`;
      if (done.has(key)) continue;
      done.add(key);
      try {
        const res = await ensureSummary(clusterId, mode, { now: opts.now });
        if (res.generated) stats.generated++;
        else if (res.failure) {
          stats.failed++;
          if (STOPPING.has(res.failure)) {
            stats.stoppedReason = res.failure;
            return stats;
          }
        } else stats.cached++;
      } catch (err) {
        if (err instanceof NotFoundError) continue; // merged away meanwhile
        throw err;
      }
    }
  }
  return stats;
}
