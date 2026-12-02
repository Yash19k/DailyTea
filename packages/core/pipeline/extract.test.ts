import { describe, expect, it } from 'vitest';
import { extractFromHtml, isExtractableUrl, MAX_ARTICLE_CHARS, MIN_ARTICLE_CHARS } from './extract';

const URL_ = 'https://news.example.com/2026/12/03/fast-database';

const paragraph = (i: number) =>
  `<p>Paragraph ${i}: the startup said its new storage engine compacts data in the background, ` +
  `keeps hot rows in memory and replicates writes across regions without manual tuning.</p>`;

function page(body: string, head = ''): string {
  return `<!doctype html><html lang="en-US"><head><title>Fast database</title>
    <meta property="og:image" content="/img/cover.jpg">${head}</head>
    <body><nav><a href="/">Home</a> <a href="/tech">Tech</a></nav>
    <article><h1>Startup ships a faster database engine</h1>${body}</article>
    <footer>© Example News</footer></body></html>`;
}

const article = (n: number) => page(Array.from({ length: n }, (_, i) => paragraph(i)).join('\n'));

describe('extractFromHtml', () => {
  it('extracts readable text, language and an absolute image URL', () => {
    const r = extractFromHtml(article(8), URL_);
    expect(r.status).toBe('ok');
    expect(r.text).toContain('Paragraph 0: the startup said');
    expect(r.text).toContain('Paragraph 7');
    expect(r.text).not.toContain('© Example News');
    expect(r.text!.length).toBeGreaterThan(MIN_ARTICLE_CHARS);
    expect(r.lang).toBe('en');
    expect(r.imageUrl).toBe('https://news.example.com/img/cover.jpg');
  });

  it('marks short pages paywalled so summaries fall back to title + excerpt', () => {
    const r = extractFromHtml(article(2), URL_);
    expect(r.status).toBe('paywalled');
    expect(r.reason).toMatch(/^only \d+ chars$/);
    expect(r.text).toBeTruthy();
  });

  it('detects paywall markers near the end of the text', () => {
    const body = `${Array.from({ length: 8 }, (_, i) => paragraph(i)).join('\n')}
      <p>Subscribe now to continue reading this story and the rest of our coverage.</p>`;
    const r = extractFromHtml(page(body), URL_);
    expect(r).toMatchObject({ status: 'paywalled', reason: 'paywall marker' });
  });

  it('honours isAccessibleForFree=false in JSON-LD', () => {
    const ld = `<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script>`;
    const r = extractFromHtml(
      page(Array.from({ length: 8 }, (_, i) => paragraph(i)).join(''), ld),
      URL_,
    );
    expect(r).toMatchObject({ status: 'paywalled', reason: 'isAccessibleForFree=false' });
  });

  it('fails cleanly on pages without readable content', () => {
    const r = extractFromHtml('<html><body><nav>Menu</nav></body></html>', URL_);
    expect(r.status).toBe('failed');
    expect(r.text).toBeNull();
  });

  it('caps very long articles', () => {
    const r = extractFromHtml(article(400), URL_);
    expect(r.status).toBe('ok');
    expect(r.text!.length).toBeLessThanOrEqual(MAX_ARTICLE_CHARS);
  });
});

describe('isExtractableUrl', () => {
  it('allows publisher pages and refuses aggregators and social hosts', () => {
    expect(isExtractableUrl('https://techcrunch.com/2026/12/03/x')).toBe(true);
    expect(isExtractableUrl('http://example.org/a')).toBe(true);
    expect(isExtractableUrl('https://news.google.com/rss/articles/CBMi123')).toBe(false);
    expect(isExtractableUrl('https://bsky.app/profile/x/post/1')).toBe(false);
    expect(isExtractableUrl('https://news.ycombinator.com/item?id=1')).toBe(false);
    expect(isExtractableUrl('https://www.youtube.com/watch?v=1')).toBe(false);
    expect(isExtractableUrl('ftp://example.org/file')).toBe(false);
    expect(isExtractableUrl('not a url')).toBe(false);
  });
});
