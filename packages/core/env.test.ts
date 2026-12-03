import { describe, expect, it } from 'vitest';
import { envSchema } from './env';

describe('envSchema', () => {
  it('takes Bluesky handles as the app shows them, with a leading @', () => {
    const env = envSchema.parse({
      BLUESKY_HANDLE: ' @name.bsky.social ',
      BLUESKY_WATCHLIST: '@a.bsky.social, b.example.com',
    });
    expect(env.BLUESKY_HANDLE).toBe('name.bsky.social');
    expect(env.BLUESKY_WATCHLIST).toEqual(['a.bsky.social', 'b.example.com']);
  });

  it('leaves the Bluesky settings unset when they are missing', () => {
    const env = envSchema.parse({});
    expect(env.BLUESKY_HANDLE).toBeUndefined();
    expect(env.BLUESKY_WATCHLIST).toEqual([]);
  });
});
