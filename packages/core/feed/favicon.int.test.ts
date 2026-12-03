import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb } from '../db/client';
import { resetDb } from '../test/db';
import { addArticle, addSource } from '../test/fixtures';
import type { HttpResult } from '../util/http';
import { getFavicon, resetFaviconCache } from './favicon';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const http = vi.hoisted(() => ({ httpRequest: vi.fn() }));
vi.mock('../util/http', () => http);

function iconResponse(contentType: string, status = 200): HttpResult {
  return {
    status,
    ok: status === 200,
    notModified: false,
    url: 'https://www.google.com/s2/favicons',
    headers: new Headers({ 'content-type': contentType }),
    body: '',
    bytes: PNG,
    etag: null,
    lastModified: null,
  };
}

beforeEach(async () => {
  await resetDb();
  resetFaviconCache();
  http.httpRequest.mockReset();
});
afterAll(closeDb);

describe('getFavicon', () => {
  it('fetches icons only for outlets we have stored, and caches them', async () => {
    const src = await addSource({ slug: 'wire' });
    await addArticle(src, { title: 'Story', outletDomain: 'techcrunch.com' });
    http.httpRequest.mockResolvedValue(iconResponse('image/png'));

    const icon = await getFavicon('techcrunch.com');
    expect(icon).toMatchObject({ kind: 'image', contentType: 'image/png' });
    expect(await getFavicon('techcrunch.com')).toMatchObject({ kind: 'image' });
    expect(http.httpRequest).toHaveBeenCalledTimes(1);

    // Not an outlet of ours: a letter tile, and no request leaves the server.
    const other = await getFavicon('attacker.example');
    expect(other).toMatchObject({ kind: 'fallback' });
    expect(other.kind === 'fallback' && other.svg).toContain('>A</text>');
    expect(http.httpRequest).toHaveBeenCalledTimes(1);
  });

  it('falls back to a tile for missing or non-raster icons', async () => {
    const src = await addSource({ slug: 'wire' });
    await addArticle(src, { title: 'One', outletDomain: 'svg.example.com' });
    await addArticle(src, { title: 'Two', outletDomain: 'gone.example.com' });
    http.httpRequest.mockResolvedValueOnce(iconResponse('image/svg+xml'));
    http.httpRequest.mockResolvedValueOnce(iconResponse('image/png', 404));
    expect(await getFavicon('svg.example.com')).toMatchObject({ kind: 'fallback' });
    expect(await getFavicon('gone.example.com')).toMatchObject({ kind: 'fallback' });
  });

  it('recognizes outlets by article URL when the outlet domain is unknown', async () => {
    const src = await addSource({ slug: 'blog' });
    await addArticle(src, {
      title: 'Post',
      url: 'https://www.example.org/post',
      outletDomain: null,
    });
    http.httpRequest.mockResolvedValue(iconResponse('image/x-icon'));
    expect(await getFavicon('example.org')).toMatchObject({ kind: 'image' });
  });
});
