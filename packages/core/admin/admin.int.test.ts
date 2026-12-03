import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { jobRuns, sourceRuns, sources, type Source } from '../db/schema';
import { getEnv } from '../env';
import { runJobsInProcess } from '../jobs/registry';
import { recordUsage } from '../llm/usage';
import { clearSettingsCache, getSetting } from '../settings';
import { resetDb } from '../test/db';
import { addArticle, addSource, addStory } from '../test/fixtures';
import { NotFoundError } from '../util/errors';
import { getBotStatus, HEARTBEAT_STALE_MIN, recordBotStatus } from './bot';
import { recentJobRuns, REMOTE_JOBS, triggerAdminAction } from './jobs';
import { rankingPreview, saveRankingWeights } from './ranking';
import { adminSources, sourcePatchSchema, updateSource } from './sources';
import { llmUsageView } from './usage';

const NOW = new Date('2026-12-03T06:00:00Z'); // 11:30 IST
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

beforeEach(async () => {
  await resetDb();
  clearSettingsCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(closeDb);

describe('adminSources / updateSource', () => {
  let feed: Source;
  let scraper: Source;
  let broken: Source;

  beforeEach(async () => {
    feed = await addSource({
      slug: 'feed',
      name: 'A Feed',
      lastFetchedAt: minutesAgo(10),
      lastStatus: 'ok',
      lastItemCount: 20,
    });
    scraper = await addSource({
      slug: 'lab',
      name: 'B Lab',
      type: 'scrape_list',
      config: { brittle: true },
      lastFetchedAt: minutesAgo(15),
      lastStatus: 'empty',
      lastItemCount: 0,
    });
    broken = await addSource({
      slug: 'gone',
      name: 'C Gone',
      enabled: false,
      consecutiveFailures: 5,
      disabledReason: 'Disabled after 5 failures in a row',
      lastStatus: 'error',
      lastError: 'HTTP 404',
      lastFetchedAt: minutesAgo(90),
    });
    await getDb()
      .insert(sourceRuns)
      .values([
        { sourceId: feed.id, startedAt: minutesAgo(10), status: 'ok', itemsFound: 20 },
        { sourceId: feed.id, startedAt: minutesAgo(30), status: 'ok', itemsFound: 20 },
        { sourceId: broken.id, startedAt: minutesAgo(90), status: 'error', error: 'HTTP 404' },
        // Older than 24 h: not counted.
        { sourceId: feed.id, startedAt: minutesAgo(26 * 60), status: 'error' },
      ]);
    await addArticle(feed, { title: 'New today', fetchedAt: minutesAgo(10) });
    await addArticle(feed, { title: 'Two days old', fetchedAt: minutesAgo(48 * 60) });
  });

  it('lists every source with its state, 24 h runs and new articles', async () => {
    const list = await adminSources(NOW);
    expect(list.map((s) => [s.slug, s.state])).toEqual([
      ['feed', 'ok'],
      ['lab', 'warn'],
      ['gone', 'down'],
    ]);
    const [a, b, c] = list;
    expect(a).toMatchObject({ runs24h: 2, failures24h: 0, articles24h: 1, weight: 1 });
    expect(b).toMatchObject({ brittle: true, type: 'scrape_list' });
    expect(c).toMatchObject({
      enabled: false,
      failures24h: 1,
      lastError: 'HTTP 404',
      note: 'Disabled after 5 failures in a row',
    });
  });

  it('re-enabling a source clears its failure streak; weights are rounded', async () => {
    await updateSource(broken.id, { enabled: true }, NOW);
    const [row] = await getDb().select().from(sources).where(eq(sources.id, broken.id));
    expect(row).toMatchObject({ enabled: true, consecutiveFailures: 0, disabledReason: null });

    expect(await updateSource(feed.id, { weight: 1.234 })).toMatchObject({ weight: 1.23 });
    expect(await updateSource(scraper.id, { enabled: false })).toMatchObject({ enabled: false });
    const [off] = await getDb().select().from(sources).where(eq(sources.id, scraper.id));
    expect(off?.consecutiveFailures).toBe(0);
  });

  it('refuses unknown sources and out-of-range weights', async () => {
    await expect(updateSource(99_999, { enabled: true })).rejects.toBeInstanceOf(NotFoundError);
    expect(sourcePatchSchema.safeParse({ weight: 2 }).success).toBe(false);
    expect(sourcePatchSchema.safeParse({}).success).toBe(false);
    expect(sourcePatchSchema.safeParse({ weight: 0.5 }).success).toBe(true);
  });
});

describe('rankingPreview', () => {
  it('re-scores the window under proposed weights and compares with the saved order', async () => {
    const wire = await addSource({ slug: 'wire' });
    // A: covered by three outlets, no engagement. B: one outlet, a big HN thread.
    const a = await addStory(wire, 'Chip export rules change', {
      now: NOW,
      cluster: { sourceCount: 3 },
    });
    for (const domain of ['two.example.com', 'three.example.com']) {
      await addArticle(wire, {
        title: 'Chip export rules change',
        clusterId: a.id,
        outletDomain: domain,
        publishedAt: minutesAgo(120),
        fetchedAt: minutesAgo(120),
      });
    }
    const b = await addStory(wire, 'A tiny tool everyone on HN loves', {
      now: NOW,
      article: { engagement: { hn: { id: 1, points: 900, comments: 400 } } },
    });

    const coverageOnly = { coverage: 2, engagement: 0, authority: 0, momentum: 0, gravity: 0.8 };
    const engagementOnly = { coverage: 0, engagement: 2, authority: 0, momentum: 0, gravity: 0.8 };
    await saveRankingWeights(coverageOnly);

    const preview = await rankingPreview(engagementOnly, { now: NOW });
    expect(preview.saved).toEqual(coverageOnly);
    expect(preview.considered).toBe(2);
    expect(preview.top.map((t) => [t.id, t.savedRank])).toEqual([
      [b.id, 2],
      [a.id, 1],
    ]);
    expect(preview.top[0]!.hotScore).toBeGreaterThan(0);

    const same = await rankingPreview(coverageOnly, { now: NOW, limit: 1 });
    expect(same.top.map((t) => [t.id, t.savedRank])).toEqual([[a.id, 1]]);
  });

  it('saves weights for the rank job', async () => {
    const w = { coverage: 1.5, engagement: 0.6, authority: 0.3, momentum: 0.4, gravity: 1.1 };
    await saveRankingWeights(w);
    clearSettingsCache();
    expect(await getSetting('ranking_weights')).toEqual(w);
  });
});

describe('llmUsageView', () => {
  it("sums today's calls per feature against the caps", async () => {
    await recordUsage({
      feature: 'summary',
      provider: 'mock',
      model: 'fast',
      calls: 2,
      inputTokens: 100,
      now: NOW,
    });
    await recordUsage({
      feature: 'summary',
      provider: 'mock',
      model: 'smart',
      failures: 1,
      now: NOW,
    });
    await recordUsage({ feature: 'classify', provider: 'mock', model: 'fast', now: NOW });
    // Yesterday (IST): not counted.
    await recordUsage({
      feature: 'chat',
      provider: 'mock',
      model: 'fast',
      now: new Date('2026-12-02T12:00:00Z'),
    });

    const view = await llmUsageView(NOW);
    expect(view.date).toBe('2026-12-03');
    expect(view.total).toBe(4);
    expect(view.dailyCap).toBe(getEnv().LLM_DAILY_CALL_CAP);
    const summary = view.features.find((f) => f.feature === 'summary');
    expect(summary).toMatchObject({ calls: 3, failures: 1, cap: 250, inputTokens: 100 });
    expect(summary?.models.sort()).toEqual(['fast', 'smart']);
    expect(view.features.find((f) => f.feature === 'chat')?.calls).toBe(0);
  });
});

describe('job log and run-now', () => {
  it('lists the latest runs first with their duration', async () => {
    await getDb()
      .insert(jobRuns)
      .values([
        {
          job: 'rank',
          status: 'ok',
          startedAt: minutesAgo(30),
          finishedAt: minutesAgo(29),
          stats: { ranked: 5 },
        },
        {
          job: 'classify',
          status: 'error',
          startedAt: minutesAgo(10),
          finishedAt: minutesAgo(10),
          error: 'boom',
        },
        { job: 'ingest-dispatch', status: 'running', startedAt: minutesAgo(1) },
      ]);
    const runs = await recentJobRuns(2);
    expect(runs.map((r) => [r.job, r.status])).toEqual([
      ['ingest-dispatch', 'running'],
      ['classify', 'error'],
    ]);
    expect(runs[0]!.durationMs).toBeNull();
    expect(runs[1]).toMatchObject({ error: 'boom', durationMs: 0 });
  });

  it('hands the job to the admin-run function when an invoker is given', async () => {
    const invoke = vi.fn(async () => undefined);
    expect(await triggerAdminAction('top5', { invoke })).toEqual({
      action: 'top5',
      mode: 'remote',
      jobs: ['share-picker'],
    });
    expect(invoke).toHaveBeenCalledWith('share-picker');
    await triggerAdminAction('ingest', { invoke });
    expect(invoke).toHaveBeenLastCalledWith('ingest-dispatch');
    expect([...REMOTE_JOBS].sort()).toEqual(
      ['digest-rebuild', 'ingest-dispatch', 'quiz-regenerate', 'rank', 'share-picker'].sort(),
    );
  });

  it('refuses to run in the background inside a Lambda without the function', async () => {
    vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', 'techpulse-web');
    await expect(
      triggerAdminAction('digest', { runLocal: runJobsInProcess }),
    ).rejects.toMatchObject({ status: 503 });
    vi.unstubAllEnvs();
    // Without a runner there is nothing to run the jobs with.
    await expect(triggerAdminAction('digest')).rejects.toMatchObject({ status: 503 });
  });

  it('runs the jobs in this process otherwise, recording each run', async () => {
    const runLocal = runJobsInProcess;
    const result = await triggerAdminAction('digest', { runLocal });
    expect(result).toEqual({ action: 'digest', mode: 'local', jobs: ['digest-rebuild'] });
    // A second tap while it runs is refused.
    await expect(triggerAdminAction('digest', { runLocal })).rejects.toMatchObject({
      status: 409,
    });
    await vi.waitFor(
      async () => {
        const [run] = await getDb().select().from(jobRuns).where(eq(jobRuns.job, 'digest-rebuild'));
        expect(run?.status).toBe('ok');
      },
      { timeout: 15_000, interval: 100 },
    );
  });
});

describe('WhatsApp bot status', () => {
  it('keeps when the current state began, and marks silence as stale', async () => {
    await recordBotStatus({ state: 'connected', groupConfigured: true }, minutesAgo(30));
    const { status } = await recordBotStatus(
      { state: 'connected', groupConfigured: true, lastPostedDate: '2026-12-03' },
      minutesAgo(5),
    );
    expect(status).toMatchObject({
      state: 'connected',
      since: minutesAgo(30).toISOString(),
      at: minutesAgo(5).toISOString(),
      lastPostedDate: '2026-12-03',
    });
    expect((await getBotStatus(NOW)).stale).toBe(false);
    const later = new Date(NOW.getTime() + HEARTBEAT_STALE_MIN * 60_000);
    expect((await getBotStatus(later)).stale).toBe(true);
  });

  it('a logout starts a new state (the admin push needs VAPID keys)', async () => {
    await recordBotStatus({ state: 'connected' }, minutesAgo(30));
    const out = await recordBotStatus({ state: 'logged_out', detail: 'Connection Failure' }, NOW);
    expect(out.status.since).toBe(NOW.toISOString());
    expect(out.pushed).toBe(false); // no VAPID keys in tests: nothing sent, nothing thrown
    const view = await getBotStatus(NOW);
    expect(view.status?.state).toBe('logged_out');
  });
});
