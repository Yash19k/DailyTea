import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { middleware } from './middleware';

const SECRET = 's'.repeat(48);
const call = (headers: Record<string, string> = {}) =>
  middleware(new NextRequest('https://example.cloudfront.net/api/feed', { headers }));

afterEach(() => vi.unstubAllEnvs());

describe('middleware (origin check)', () => {
  it('lets everything through when no secret is configured', () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', '');
    expect(call().status).toBe(200);
  });

  it('passes requests carrying the CloudFront secret and refuses the rest', async () => {
    vi.stubEnv('ORIGIN_VERIFY_SECRET', SECRET);
    expect(call({ 'x-origin-verify': SECRET }).status).toBe(200);

    const direct = call();
    expect(direct.status).toBe(403);
    expect(await direct.json()).toEqual({
      error: { code: 'forbidden', message: 'Open TechPulse through its public address.' },
    });
    expect(call({ 'x-origin-verify': `${SECRET}x` }).status).toBe(403);
    expect(call({ 'x-origin-verify': 'wrong' }).status).toBe(403);
  });
});
