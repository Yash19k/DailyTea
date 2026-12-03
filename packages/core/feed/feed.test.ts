import { describe, expect, it } from 'vitest';
import { ValidationError } from '../util/errors';
import { cardExcerpt } from './cards';
import { decodeCursor, encodeCursor } from './cursor';
import { faviconFallbackSvg, normalizeFaviconDomain } from './favicon';
import { blueskyPostUrl, discussionsOf } from './story';

const ID = '0b6f3f9e-5a59-4a5e-9d0e-2f1f6d7c8a90';

describe('feed cursors', () => {
  it('round-trips every sort', () => {
    const hot = { sort: 'hot', score: 0.1 + 0.2, id: ID } as const;
    expect(decodeCursor(encodeCursor(hot), 'hot')).toEqual(hot);
    const fresh = { sort: 'new', at: '2026-12-03T06:30:00.123Z', id: ID } as const;
    expect(decodeCursor(encodeCursor(fresh), 'new')).toEqual(fresh);
    const covered = { sort: 'covered', sources: 7, score: 1.5, id: ID } as const;
    expect(decodeCursor(encodeCursor(covered), 'covered')).toEqual(covered);
  });

  it('rejects garbage, tampering and a cursor from another sort', () => {
    expect(() => decodeCursor('%%%', 'hot')).toThrow(ValidationError);
    expect(() => decodeCursor(encodeCursor({ sort: 'hot', score: 1, id: ID }), 'new')).toThrow(
      ValidationError,
    );
    const bad = Buffer.from(JSON.stringify({ sort: 'hot', score: 1, id: "'; drop" })).toString(
      'base64url',
    );
    expect(() => decodeCursor(bad, 'hot')).toThrow(ValidationError);
  });
});

describe('cardExcerpt', () => {
  it('keeps at most 30 words of plain text', () => {
    const long = Array.from({ length: 50 }, (_, i) => `word${i}`).join(' ');
    const out = cardExcerpt(`<p>${long}</p>`, 'A title')!;
    expect(out.split(' ')).toHaveLength(30);
    expect(out.endsWith('…')).toBe(true);
  });

  it('drops a description that only repeats the headline', () => {
    expect(cardExcerpt('OpenAI ships Dots - The Verge', 'OpenAI ships Dots')).toBeNull();
    expect(cardExcerpt('Comments', 'Show HN: a thing')).toBeNull();
    expect(cardExcerpt('Show HN: a thing comments', 'Show HN: a thing')).toBeNull();
    // A sentence that merely opens with the headline is kept whole.
    expect(
      cardExcerpt(
        'Gemini 4 Live and Gemini 4 Live Translate bring faster audio and live translation.',
        'Gemini 4 Live and Gemini 4 Live Translate',
      ),
    ).toBe('Gemini 4 Live and Gemini 4 Live Translate bring faster audio and live translation.');
    expect(cardExcerpt(null, 'x')).toBeNull();
    expect(
      cardExcerpt(
        'OpenAI ships Dots. The agent books travel and orders food for you.',
        'OpenAI ships Dots',
      ),
    ).toBe('The agent books travel and orders food for you.');
  });
});

describe('favicons', () => {
  it('accepts plain hostnames only', () => {
    expect(normalizeFaviconDomain('WWW.TechCrunch.com')).toBe('techcrunch.com');
    expect(normalizeFaviconDomain('news.ycombinator.com')).toBe('news.ycombinator.com');
    for (const bad of [
      '',
      'localhost',
      '127.0.0.1',
      'a.com:8080',
      'a.com/x',
      'a..com',
      '-a.com',
      null,
    ]) {
      expect(normalizeFaviconDomain(bad)).toBeNull();
    }
  });

  it('draws a stable letter tile', () => {
    const svg = faviconFallbackSvg('theverge.com');
    expect(svg).toBe(faviconFallbackSvg('theverge.com'));
    expect(svg).toContain('>T</text>');
    expect(svg.startsWith('<svg')).toBe(true);
  });
});

describe('discussions', () => {
  it('builds Bluesky web links from at:// URIs', () => {
    expect(blueskyPostUrl('at://did:plc:abc/app.bsky.feed.post/3kxyz')).toBe(
      'https://bsky.app/profile/did:plc:abc/post/3kxyz',
    );
    expect(blueskyPostUrl('https://example.com')).toBeNull();
  });

  it('lists each thread once, biggest first', () => {
    const d = discussionsOf([
      { lobsters: { score: 20, comments: 4, id: 'abc123' } },
      { hn: { id: 1, points: 5, comments: 1 } },
      null,
      { hn: { id: 1, points: 5, comments: 1 } },
    ]);
    expect(d.map((x) => [x.platform, x.stats])).toEqual([
      ['lobsters', '20 pts · 4 comments'],
      ['hn', '5 pts · 1 comment'],
    ]);
  });
});
