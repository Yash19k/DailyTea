import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, isShortener, outletDomain } from './canonicalize';

const c = canonicalizeUrl;

describe('canonicalizeUrl', () => {
  it('lowercases the host and strips www/m/amp subdomains', () => {
    expect(c('https://WWW.TechCrunch.com/2026/12/03/story/')).toBe(
      'https://techcrunch.com/2026/12/03/story',
    );
    expect(c('https://m.economictimes.com/tech/story')).toBe(
      'https://economictimes.com/tech/story',
    );
    expect(c('https://amp.theguardian.com/technology/x')).toBe(
      'https://theguardian.com/technology/x',
    );
    expect(c('https://www.m.example.com/a')).toBe('https://example.com/a');
  });

  it('does not strip a prefix that is the whole registrable name', () => {
    expect(c('https://m.com/page')).toBe('https://m.com/page');
    expect(c('https://amp.dev/about')).toBe('https://amp.dev/about');
  });

  it('removes /amp paths and AMP suffixes', () => {
    expect(c('https://example.com/news/story/amp')).toBe('https://example.com/news/story');
    expect(c('https://example.com/news/story/amp/')).toBe('https://example.com/news/story');
    expect(c('https://example.com/amp/news/story')).toBe('https://example.com/news/story');
    expect(c('https://example.com/news/story.amp.html')).toBe(
      'https://example.com/news/story.html',
    );
    expect(c('https://example.com/news/story?amp=1')).toBe('https://example.com/news/story');
  });

  it('removes tracking params and keeps meaningful ones (sorted)', () => {
    expect(
      c(
        'https://example.com/a?utm_source=x&utm_medium=y&fbclid=1&gclid=2&ref=hn&ncid=rss&id=42&page=2',
      ),
    ).toBe('https://example.com/a?id=42&page=2');
    expect(c('https://example.com/a?UTM_Campaign=Z&b=2&a=1')).toBe('https://example.com/a?a=1&b=2');
    expect(c('https://news.ycombinator.com/item?id=123')).toBe(
      'https://news.ycombinator.com/item?id=123',
    );
  });

  it('drops fragments, trailing slashes, default ports and normalizes the scheme', () => {
    expect(c('http://example.com:80/a/b/#comments')).toBe('https://example.com/a/b');
    expect(c('https://example.com:443/')).toBe('https://example.com');
    expect(c('https://example.com')).toBe('https://example.com');
    expect(c('https://example.com:8080/x')).toBe('https://example.com:8080/x');
    expect(c('https://example.com//double//slash/')).toBe('https://example.com/double/slash');
  });

  it('treats http and https, www and bare as the same story', () => {
    const variants = [
      'http://www.theverge.com/2026/12/3/ai-story',
      'https://theverge.com/2026/12/3/ai-story/',
      'https://www.theverge.com/2026/12/3/ai-story?utm_source=rss#top',
    ];
    expect(new Set(variants.map(c)).size).toBe(1);
  });

  it('maps arXiv and HF Papers links to one identity', () => {
    const id = 'https://arxiv.org/abs/2611.36290';
    expect(c('https://arxiv.org/abs/2611.36290v2')).toBe(id);
    expect(c('https://arxiv.org/pdf/2611.36290v1.pdf')).toBe(id);
    expect(c('https://arxiv.org/html/2611.36290')).toBe(id);
    expect(c('https://huggingface.co/papers/2611.36290')).toBe(id);
  });

  it('normalizes GitHub repo links case-insensitively', () => {
    expect(c('https://github.com/Obra/SuperPowers')).toBe('https://github.com/obra/superpowers');
    expect(c('https://github.com/obra/superpowers.git')).toBe(
      'https://github.com/obra/superpowers',
    );
    expect(c('https://github.com/Obra/SuperPowers/blob/main/README.md')).toBe(
      'https://github.com/obra/superpowers/blob/main/README.md',
    );
  });

  it('normalizes YouTube links to the video id', () => {
    expect(c('https://youtu.be/abc123?si=xyz')).toBe('https://youtube.com/watch?v=abc123');
    expect(c('https://m.youtube.com/watch?v=abc123&feature=share&t=10')).toBe(
      'https://youtube.com/watch?v=abc123',
    );
  });

  it('rejects non-http(s) and garbage input', () => {
    expect(c('mailto:someone@example.com')).toBeUndefined();
    expect(c('javascript:alert(1)')).toBeUndefined();
    expect(c('not a url')).toBeUndefined();
    expect(c('')).toBeUndefined();
  });

  it('keeps case-sensitive paths intact', () => {
    expect(c('https://example.com/Path/To/Story')).toBe('https://example.com/Path/To/Story');
  });
});

describe('isShortener / outletDomain', () => {
  it('recognises known shorteners', () => {
    expect(isShortener('https://bit.ly/abc')).toBe(true);
    expect(isShortener('https://t.co/xyz')).toBe(true);
    expect(isShortener('https://www.bit.ly/abc')).toBe(true);
    expect(isShortener('https://techcrunch.com/abc')).toBe(false);
  });

  it('derives the outlet domain', () => {
    expect(outletDomain('https://www.techcrunch.com/x')).toBe('techcrunch.com');
    expect(outletDomain('https://m.economictimes.com/x')).toBe('economictimes.indiatimes.com');
    expect(outletDomain('https://economictimes.indiatimes.com/tech/x')).toBe(
      'economictimes.indiatimes.com',
    );
    expect(outletDomain('https://m.livemint.com/x')).toBe('livemint.com');
    expect(outletDomain('nope')).toBeUndefined();
  });
});
