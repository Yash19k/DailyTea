import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { settings } from '../db/schema';
import { resetDb } from '../test/db';
import { clearSettingsCache, DEFAULT_LLM_CAPS, getSetting, setSetting, SETTING_DEFAULTS } from '.';

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
});
afterAll(closeDb);

describe('settings', () => {
  it('returns the defaults when nothing is stored', async () => {
    expect(await getSetting('llm_caps')).toEqual(DEFAULT_LLM_CAPS);
    expect(await getSetting('topic_boosts')).toEqual(SETTING_DEFAULTS.topic_boosts);
  });

  it('merges a stored partial override over the defaults', async () => {
    expect(await setSetting('llm_caps', { chat: 5 })).toEqual({ ...DEFAULT_LLM_CAPS, chat: 5 });
    expect(await getSetting('llm_caps')).toEqual({ ...DEFAULT_LLM_CAPS, chat: 5 });
    const [row] = await getDb().select().from(settings);
    expect(row).toMatchObject({ key: 'llm_caps', value: { chat: 5 } }); // only the override
  });

  it('rejects invalid overrides', async () => {
    await expect(setSetting('llm_caps', { chat: -1 })).rejects.toThrow();
    await expect(getDb().select().from(settings)).resolves.toEqual([]);
  });

  it('falls back to the defaults when the stored value is invalid', async () => {
    await getDb()
      .insert(settings)
      .values({ key: 'topic_boosts', value: { 'AI & LLMs': 'lots' } });
    expect(await getSetting('topic_boosts')).toEqual(SETTING_DEFAULTS.topic_boosts);
  });

  it('caches values until the cache is cleared', async () => {
    await getSetting('llm_caps');
    await getDb()
      .insert(settings)
      .values({ key: 'llm_caps', value: { chat: 1 } });
    expect((await getSetting('llm_caps')).chat).toBe(DEFAULT_LLM_CAPS.chat);
    clearSettingsCache();
    expect((await getSetting('llm_caps')).chat).toBe(1);
  });
});
