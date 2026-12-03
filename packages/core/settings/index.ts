import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { settings } from '../db/schema';
import { DEFAULT_RANKING_WEIGHTS } from '../ranking/hot';
import { RANKING_WEIGHT_FIELDS, type RankingWeights } from '../shared/admin';
import { CATEGORIES, DEFAULT_TOPIC_BOOSTS, type Category } from '../shared/categories';
import { getLogger } from '../util/logger';

/**
 * Admin-editable runtime settings (SPEC §4 `settings`): ranking weights (SPEC §6.1), topic
 * boosts and per-feature LLM caps. Stored values are partial overrides merged over these defaults,
 * so adding a new key never needs a migration. Cached per process for 60 s.
 */

const capInt = z.number().int().min(0).max(100_000);

export const LLM_FEATURES = [
  'embed',
  'classify',
  'share',
  'summary',
  'chat',
  'quiz',
  'digest',
] as const;
export type LLMFeature = (typeof LLM_FEATURES)[number];

/** Calls per IST day. The global LLM_DAILY_CALL_CAP (env) applies on top of these. */
export const DEFAULT_LLM_CAPS: Record<LLMFeature, number> = {
  embed: 300, // 64 texts per call
  classify: 200, // 20 clusters per call
  share: 30, // hourly share picker
  summary: 250,
  chat: 150,
  quiz: 10,
  digest: 5,
};

const SCHEMAS = {
  llm_caps: z.object(
    Object.fromEntries(LLM_FEATURES.map((f) => [f, capInt])) as Record<LLMFeature, typeof capInt>,
  ),
  topic_boosts: z.object(
    Object.fromEntries(CATEGORIES.map((c) => [c, z.number().min(0).max(3)])) as Record<
      Category,
      z.ZodNumber
    >,
  ),
  ranking_weights: z.object(
    Object.fromEntries(
      RANKING_WEIGHT_FIELDS.map((f) => [f.key, z.number().min(f.min).max(f.max)]),
    ) as Record<keyof RankingWeights, z.ZodNumber>,
  ),
};

/** Validates a full ranking-weights object (admin sliders). */
export const rankingWeightsSchema = SCHEMAS.ranking_weights;

export type SettingKey = keyof typeof SCHEMAS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SCHEMAS)[K]>;

export const SETTING_DEFAULTS: { [K in SettingKey]: SettingValue<K> } = {
  llm_caps: DEFAULT_LLM_CAPS,
  topic_boosts: DEFAULT_TOPIC_BOOSTS,
  ranking_weights: { ...DEFAULT_RANKING_WEIGHTS },
};

const TTL_MS = 60_000;
const cache = new Map<SettingKey, { value: unknown; at: number }>();

/** Defaults merged with the stored override; invalid stored values fall back to defaults. */
export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as SettingValue<K>;
  const defaults = SETTING_DEFAULTS[key];
  let value: SettingValue<K> = defaults;
  try {
    const [row] = await getDb().select().from(settings).where(eq(settings.key, key));
    if (row) {
      const merged = { ...defaults, ...(row.value as object) };
      const parsed = SCHEMAS[key].safeParse(merged);
      if (parsed.success) value = parsed.data as SettingValue<K>;
      else
        getLogger('settings').warn(
          { key, issues: parsed.error.issues },
          'invalid stored setting; using defaults',
        );
    }
  } catch (err) {
    getLogger('settings').warn({ key, err }, 'settings read failed; using defaults');
  }
  cache.set(key, { value, at: Date.now() });
  return value;
}

/** Stores a (partial) override after validating it merged with the defaults. */
export async function setSetting<K extends SettingKey>(
  key: K,
  override: Partial<SettingValue<K>>,
): Promise<SettingValue<K>> {
  const merged = SCHEMAS[key].parse({ ...SETTING_DEFAULTS[key], ...override }) as SettingValue<K>;
  await getDb()
    .insert(settings)
    .values({ key, value: override, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value: override, updatedAt: new Date() } });
  cache.delete(key);
  return merged;
}

export function clearSettingsCache(): void {
  cache.clear();
}
