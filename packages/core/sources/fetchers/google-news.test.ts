import { describe, expect, it } from 'vitest';
import { decodeGoogleNewsUrl, splitGoogleNewsTitle } from './google-news';

/** Builds an old-style article id: protobuf-framed URL, base64url-encoded. */
function oldStyleId(url: string): string {
  const framed = Buffer.concat([
    Buffer.from([0x08, 0x13, 0x22, url.length]),
    Buffer.from(url, 'latin1'),
    Buffer.from([0xd2, 0x01, 0x00]),
  ]);
  return framed.toString('base64url');
}

describe('decodeGoogleNewsUrl', () => {
  it('decodes publisher URLs embedded in old-style ids', () => {
    const target = 'https://www.example.com/tech/2026/12/03/chip-news';
    const link = `https://news.google.com/rss/articles/${oldStyleId(target)}?oc=5`;
    expect(decodeGoogleNewsUrl(link)).toBe(target);
  });

  it('returns undefined for modern opaque ids and non-Google links', () => {
    const opaque = Buffer.from([
      0x08,
      0x13,
      0x22,
      0x10,
      ...Buffer.from('AU_yqLOpaqueId01'),
    ]).toString('base64url');
    expect(
      decodeGoogleNewsUrl(`https://news.google.com/rss/articles/${opaque}?oc=5`),
    ).toBeUndefined();
    expect(decodeGoogleNewsUrl('https://www.example.com/story')).toBeUndefined();
    expect(decodeGoogleNewsUrl('not a url')).toBeUndefined();
  });
});

describe('splitGoogleNewsTitle', () => {
  it('strips the trailing publisher when it matches <source>', () => {
    expect(splitGoogleNewsTitle('Nvidia unveils new chip - The Verge', 'The Verge')).toEqual({
      headline: 'Nvidia unveils new chip',
      publisher: 'The Verge',
    });
  });

  it('only splits on the last separator and matches case-insensitively', () => {
    expect(splitGoogleNewsTitle('Self-driving - the next decade - REUTERS', 'Reuters')).toEqual({
      headline: 'Self-driving - the next decade',
      publisher: 'Reuters',
    });
  });

  it('keeps the title intact when the tail is not the publisher', () => {
    expect(splitGoogleNewsTitle('Q3 results - beat estimates', 'Mint')).toEqual({
      headline: 'Q3 results - beat estimates',
      publisher: 'Mint',
    });
  });

  it('drops a second suffix that repeats the outlet name', () => {
    expect(
      splitGoogleNewsTitle(
        'Phone X gets an update - Gadgetsite.com news - Gadgetsite.com',
        'Gadgetsite.com',
      ),
    ).toEqual({ headline: 'Phone X gets an update', publisher: 'Gadgetsite.com' });
    // …but not a dash clause that merely precedes the publisher.
    expect(
      splitGoogleNewsTitle('Self-driving - the next decade - Reuters', 'Reuters').headline,
    ).toBe('Self-driving - the next decade');
  });

  it('infers the publisher from the tail when <source> is missing', () => {
    expect(splitGoogleNewsTitle('Startup raises $10M - Inc42')).toEqual({
      headline: 'Startup raises $10M',
      publisher: 'Inc42',
    });
    expect(splitGoogleNewsTitle('No separator here')).toEqual({
      headline: 'No separator here',
      publisher: undefined,
    });
  });
});
