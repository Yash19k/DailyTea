import { describe, expect, it } from 'vitest';
import { ApiError, SiteApi } from './api.ts';

const TOKEN = 'synthetic-bot-token-0123456789abcdef0123';

function fakeFetch(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return answer(String(input), init ?? {});
  }) as typeof globalThis.fetch;
  const api = new SiteApi({
    siteUrl: 'https://tp.example/',
    token: TOKEN,
    version: '0.1.0',
    fetch,
  });
  return { api, calls };
}

const headersOf = (init: RequestInit) => new Headers(init.headers);

describe('SiteApi', () => {
  it("reads today's digest with the bot token and an honest user agent", async () => {
    const { api, calls } = fakeFetch(
      () => new Response('☀️ *TechPulse*', { headers: { 'X-Digest-Date': '2026-12-03' } }),
    );
    expect(await api.todayDigest()).toEqual({
      date: '2026-12-03',
      text: '☀️ *TechPulse*',
      postedAt: null,
    });
    expect(calls[0]!.url).toBe('https://tp.example/api/digest/today?format=whatsapp');
    const headers = headersOf(calls[0]!.init);
    expect(headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(headers.get('user-agent')).toMatch(/^TechPulseBot\/0\.1\.0 /);
  });

  it('passes on when the digest was posted, and reads 404 as "no digest yet"', async () => {
    const posted = fakeFetch(
      () =>
        new Response('text', {
          headers: { 'X-Digest-Date': '2026-12-03', 'X-Digest-Posted-At': '2026-12-03T03:01:00Z' },
        }),
    );
    expect((await posted.api.todayDigest())?.postedAt).toBe('2026-12-03T03:01:00Z');

    const none = fakeFetch(() =>
      Response.json({ error: { code: 'not_found', message: 'No stories yet' } }, { status: 404 }),
    );
    expect(await none.api.todayDigest()).toBeNull();
  });

  it("turns the site's error body into an ApiError", async () => {
    const { api } = fakeFetch(() =>
      Response.json({ error: { code: 'unauthorized', message: 'Bad token' } }, { status: 401 }),
    );
    const err = await api.todayDigest().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized', message: 'Bad token' });
  });

  it('marks the digest as posted by the bot, as JSON', async () => {
    const { api, calls } = fakeFetch(() => Response.json({ alreadyPosted: true }));
    expect(await api.markDigestPosted('2026-12-03')).toEqual({ alreadyPosted: true });
    const { url, init } = calls[0]!;
    expect(url).toBe('https://tp.example/api/digest/2026-12-03/posted');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ via: 'bot' });
  });

  it('reads and marks breaking stories, and reports status', async () => {
    const story = { id: '00000000-0000-4000-8000-000000000001', title: 'Big news', text: '🚨' };
    const { api, calls } = fakeFetch((url, init) =>
      url.endsWith('/api/bot/breaking') && init.method === 'GET'
        ? Response.json({ story })
        : Response.json({ ok: true }),
    );
    expect(await api.breaking()).toEqual(story);
    await api.markBreakingPosted(story.id);
    await api.reportStatus({ state: 'connected', groupConfigured: true });
    expect(calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /api/bot/breaking',
      'POST /api/bot/breaking',
      'POST /api/bot/status',
    ]);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ storyId: story.id });
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({
      state: 'connected',
      groupConfigured: true,
    });
  });
});
