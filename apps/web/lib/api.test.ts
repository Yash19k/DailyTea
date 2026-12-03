import { NotFoundError, RateLimitError, ValidationError } from '@techpulse/core/util';
import { describe, expect, it } from 'vitest';
import { errorResponse, handle } from './api';
import { entityHref, feedApiUrl, feedHref } from './links';

describe('handle', () => {
  it('passes successful responses through', async () => {
    const res = await handle('t', async () => Response.json({ ok: true }));
    expect(res.status).toBe(200);
  });

  it('maps app errors to the shared error shape', async () => {
    const bad = await handle('t', async () => {
      throw new ValidationError('Invalid cursor');
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: 'bad_request', message: 'Invalid cursor' } });

    const missing = await handle('t', async () => {
      throw new NotFoundError('Story not found');
    });
    expect(missing.status).toBe(404);

    const limited = await handle('t', async () => {
      throw new RateLimitError('Slow down', 30);
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('30');
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const res = await handle('t', async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.1:5432');
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('internal');
    expect(body.error.message).not.toContain('ECONNREFUSED');
  });

  it('builds error responses', async () => {
    const res = errorResponse(400, 'bad_request', 'Nope');
    expect(await res.json()).toEqual({ error: { code: 'bad_request', message: 'Nope' } });
  });
});

describe('links', () => {
  it('leaves defaults out of feed URLs', () => {
    expect(feedHref({ window: '24h', sort: 'hot' })).toBe('/');
    expect(feedHref({ category: 'ai', window: '6h', sort: 'new' })).toBe(
      '/?category=ai&window=6h&sort=new',
    );
    expect(entityHref('Nvidia')).toBe('/?entity=Nvidia&window=7d');
  });

  it('builds API URLs with a cursor', () => {
    expect(feedApiUrl({ window: '24h', sort: 'hot' })).toBe('/api/feed');
    expect(feedApiUrl({ category: 'ai', window: '24h', sort: 'hot' }, 'abc')).toBe(
      '/api/feed?category=ai&cursor=abc',
    );
  });
});
