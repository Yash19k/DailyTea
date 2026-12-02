import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { llmUsage } from '../db/schema';
import { getEnv } from '../env';
import { getSetting, type LLMFeature } from '../settings';
import { istDateString } from '../shared/time';
import { LLMUnavailableError } from '../util/errors';

/**
 * Daily LLM budget (SPEC §12): LLM_DAILY_CALL_CAP across all features plus per-feature
 * caps from `settings.llm_caps`, counted per IST day in `llm_usage`. Every provider
 * request counts as a call (failed ones too), so the caps stay conservative.
 */

export interface UsageToday {
  total: number;
  byFeature: Partial<Record<string, number>>;
}

export async function usageToday(now: Date = new Date()): Promise<UsageToday> {
  const rows = await getDb()
    .select({ feature: llmUsage.feature, calls: sql<number>`sum(${llmUsage.calls})::int` })
    .from(llmUsage)
    .where(eq(llmUsage.date, istDateString(now)))
    .groupBy(llmUsage.feature);
  const byFeature: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    byFeature[r.feature] = r.calls;
    total += r.calls;
  }
  return { total, byFeature };
}

/** Throws `LLMUnavailableError('cap_reached')` when the next call would exceed a cap. */
export async function assertWithinCaps(feature: LLMFeature, now: Date = new Date()): Promise<void> {
  const [{ total, byFeature }, caps] = await Promise.all([usageToday(now), getSetting('llm_caps')]);
  const dailyCap = getEnv().LLM_DAILY_CALL_CAP;
  if (total >= dailyCap) {
    throw new LLMUnavailableError(
      'cap_reached',
      `Daily LLM call cap reached (${total}/${dailyCap})`,
    );
  }
  const used = byFeature[feature] ?? 0;
  if (used >= caps[feature]) {
    throw new LLMUnavailableError(
      'cap_reached',
      `LLM cap for ${feature} reached (${used}/${caps[feature]})`,
    );
  }
}

export interface UsageRecord {
  feature: LLMFeature;
  provider: string;
  model: string;
  calls?: number;
  failures?: number;
  inputTokens?: number;
  outputTokens?: number;
  now?: Date;
}

export async function recordUsage(u: UsageRecord): Promise<void> {
  const values = {
    date: istDateString(u.now ?? new Date()),
    feature: u.feature,
    provider: u.provider,
    model: u.model,
    calls: u.calls ?? 1,
    failures: u.failures ?? 0,
    inputTokens: Math.round(u.inputTokens ?? 0),
    outputTokens: Math.round(u.outputTokens ?? 0),
  };
  await getDb()
    .insert(llmUsage)
    .values(values)
    .onConflictDoUpdate({
      target: [llmUsage.date, llmUsage.feature, llmUsage.model],
      set: {
        calls: sql`${llmUsage.calls} + ${values.calls}`,
        failures: sql`${llmUsage.failures} + ${values.failures}`,
        inputTokens: sql`${llmUsage.inputTokens} + ${values.inputTokens}`,
        outputTokens: sql`${llmUsage.outputTokens} + ${values.outputTokens}`,
        provider: values.provider,
      },
    });
}

/** Today's rows for admin (feature, model, calls, failures, tokens). */
export async function usageRows(now: Date = new Date()) {
  return getDb()
    .select()
    .from(llmUsage)
    .where(and(eq(llmUsage.date, istDateString(now))))
    .orderBy(llmUsage.feature);
}
