import { describe, expect, it } from 'vitest';
import { extractLink } from './bluesky';

describe('extractLink', () => {
  it('reads an external link card', () => {
    const post = {
      uri: 'at://did:plc:abc/app.bsky.feed.post/1',
      embed: {
        $type: 'app.bsky.embed.external#view',
        external: {
          uri: 'https://example.com/story',
          title: 'Story',
          description: 'Desc',
          thumb: 'https://cdn/x.jpg',
        },
      },
    };
    expect(extractLink(post)).toEqual({
      uri: 'https://example.com/story',
      title: 'Story',
      description: 'Desc',
      thumb: 'https://cdn/x.jpg',
    });
  });

  it('reads a link card nested in recordWithMedia (quote post with media)', () => {
    const post = {
      uri: 'at://x/2',
      embed: {
        $type: 'app.bsky.embed.recordWithMedia#view',
        media: { external: { uri: 'https://example.com/q' } },
      },
    };
    expect(extractLink(post)?.uri).toBe('https://example.com/q');
  });

  it('falls back to the first link facet in the post text', () => {
    const post = {
      uri: 'at://x/3',
      record: {
        text: 'big news example.com/facet',
        facets: [
          { features: [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:zzz' }] },
          {
            features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com/facet' }],
          },
        ],
      },
    };
    expect(extractLink(post)).toEqual({ uri: 'https://example.com/facet' });
  });

  it('returns undefined for posts without links', () => {
    expect(extractLink({ uri: 'at://x/4', record: { text: 'just words' } })).toBeUndefined();
    expect(extractLink({ uri: 'at://x/5', embed: { images: [] } })).toBeUndefined();
  });
});
