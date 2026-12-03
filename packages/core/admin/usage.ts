import { getEnv } from '../env';
import { usageRows } from '../llm/usage';
import { getSetting, LLM_FEATURES } from '../settings';
import type { FeatureUsage, LlmUsageView } from '../shared/admin';
import { istDateString } from '../shared/time';

/** LLM calls today (IST) against the caps, per feature (SPEC §11.7, §12). */

export async function llmUsageView(now: Date = new Date()): Promise<LlmUsageView> {
  const [rows, caps] = await Promise.all([usageRows(now), getSetting('llm_caps')]);
  const env = getEnv();
  const features = LLM_FEATURES.map((feature): FeatureUsage => {
    const mine = rows.filter((r) => r.feature === feature);
    return {
      feature,
      calls: mine.reduce((n, r) => n + r.calls, 0),
      failures: mine.reduce((n, r) => n + r.failures, 0),
      cap: caps[feature],
      inputTokens: mine.reduce((n, r) => n + r.inputTokens, 0),
      outputTokens: mine.reduce((n, r) => n + r.outputTokens, 0),
      models: [...new Set(mine.map((r) => r.model))],
    };
  });
  return {
    date: istDateString(now),
    provider: env.LLM_PROVIDER,
    total: features.reduce((n, f) => n + f.calls, 0),
    dailyCap: env.LLM_DAILY_CALL_CAP,
    features,
  };
}
