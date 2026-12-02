import { describe, expect, it } from 'vitest';
import { looksLikeHeadline, parseListingPage, spacedText } from './scrape-list';
import * as cheerio from 'cheerio';

// Synthetic fixtures that mimic the *structure* of the real pages (hashed class names,
// category links matching the item pattern, dates in sibling nodes, duplicate listings).

const ANTHROPIC_LIKE = `
<main>
  <article class="x1_card">
    <header>
      <p><a class="x2_link" href="/news/announcements">Announcements</a></p>
      <time>Oct 26, 2026</time>
    </header>
    <a class="x3_tile" href="/news/s1-filing"><h3 class="x4">Company files S-1 for proposed IPO</h3><p>Today we filed…</p></a>
  </article>
  <article class="x1_card">
    <header>
      <p><a class="x2_link" href="/news/product">Product</a></p>
      <time>Nov 20, 2026</time>
    </header>
    <a class="x3_tile" href="/news/model-launch?utm_source=home#top"><h3>Introducing a new frontier model</h3></a>
  </article>
  <ul>
    <li><a href="/news/s1-filing"><span><h3 class="font-medium">Company files S-1 for proposed IPO</h3></span></a><div>Oct 26, 2026</div></li>
    <li><a href="/news/model-launch/"><span><h3>Introducing a new frontier model</h3></span></a><div>Nov 20, 2026</div></li>
  </ul>
  <a href="https://other.example.com/news/elsewhere"><h3>An off-site story that must be ignored</h3></a>
  <a href="/careers/open-roles"><h3>Join our team and build the future</h3></a>
</main>`;

const META_LIKE = `
<div class="_hero">
  <a class="_img" href="https://ai.example.com/blog/spark-api/"><div>FEATURED</div><img src="x.png"></a>
  <div class="_meta"><div>Research</div><div><a href="https://ai.example.com/blog/spark-api/">Introducing Spark 1.1 for developers</a></div><div>July 9, 2026</div></div>
</div>
<div class="_latest">
  <div class="_row">
    <div class="_card"><a aria-label="Read How open models help robotics labs" href="https://ai.example.com/blog/robotics-labs/">FEATURED<img src="y.png"></a>
      <div><a href="https://ai.example.com/blog/robotics-labs/">How open models help robotics labs</a></div><div>Jul 27, 2026</div></div>
    <div class="_card"><a aria-label="Read Brain signals to text" href="https://ai.example.com/blog/brain-to-text/"><img src="z.png"></a>
      <div>Jun 29, 2026</div></div>
  </div>
</div>
<div class="_older">
  <div><p>March 26, 2026</p><a href="https://ai.example.com/blog/old-post/"><span>Learn More</span></a></div>
</div>`;

describe('parseListingPage', () => {
  it('finds items and their sibling dates, skipping category links', () => {
    const items = parseListingPage(ANTHROPIC_LIKE, 'https://www.example.com/news', {
      linkPattern: '^/news/[a-z0-9-]+$',
    });
    expect(items.map((i) => i.url).sort()).toEqual([
      'https://www.example.com/news/model-launch',
      'https://www.example.com/news/s1-filing',
    ]);
    const s1 = items.find((i) => i.url.endsWith('s1-filing'))!;
    expect(s1.title).toBe('Company files S-1 for proposed IPO');
    expect(s1.description).toBe('Today we filed…');
    expect(s1.date?.toISOString()).toBe('2026-10-26T12:00:00.000Z');
    const launch = items.find((i) => i.url.endsWith('model-launch'))!;
    expect(launch.date?.toISOString()).toBe('2026-11-20T12:00:00.000Z');
  });

  it('uses aria-label and headline-like link text as titles, ignoring "Learn More"', () => {
    const items = parseListingPage(META_LIKE, 'https://ai.example.com/blog/', {
      linkPattern: '^/blog/[a-z0-9-]+/?$',
      ariaLabelPrefix: 'Read ',
    });
    const byUrl = Object.fromEntries(items.map((i) => [i.url.split('/').pop(), i]));
    expect(Object.keys(byUrl).sort()).toEqual(['brain-to-text', 'robotics-labs', 'spark-api']);
    expect(byUrl['spark-api']!.title).toBe('Introducing Spark 1.1 for developers');
    expect(byUrl['spark-api']!.date?.toISOString().slice(0, 10)).toBe('2026-07-09');
    expect(byUrl['robotics-labs']!.title).toBe('How open models help robotics labs');
    expect(byUrl['robotics-labs']!.date?.toISOString().slice(0, 10)).toBe('2026-07-27');
    expect(byUrl['brain-to-text']!.title).toBe('Brain signals to text');
    expect(byUrl['brain-to-text']!.date?.toISOString().slice(0, 10)).toBe('2026-06-29');
  });

  it("never borrows another item's date from a shared container", () => {
    const html = `<ul>
      <li><a href="/news/dated-story"><h3>A story that has a date</h3></a><span>Oct 1, 2026</span></li>
      <li><a href="/news/undated-story"><h3>A story without any date</h3></a></li>
    </ul>`;
    const items = parseListingPage(html, 'https://example.com/news', {
      linkPattern: '^/news/[a-z0-9-]+$',
    });
    expect(
      items
        .find((i) => i.url.endsWith('dated-story'))
        ?.date?.toISOString()
        .slice(0, 10),
    ).toBe('2026-10-01');
    expect(items.find((i) => i.url.endsWith('undated-story'))?.date).toBeNull();
  });

  it('prefers <time datetime> over text dates', () => {
    const html = `<div><a href="/news/precise"><h2>Precisely timed announcement</h2><time datetime="2026-11-30T08:15:00Z">Nov 30</time></a></div>`;
    const [item] = parseListingPage(html, 'https://example.com/news', {
      linkPattern: '^/news/[a-z0-9-]+$',
    });
    expect(item?.date?.toISOString()).toBe('2026-11-30T08:15:00.000Z');
  });
});

describe('spacedText', () => {
  it('separates adjacent text nodes so date regexes keep their word boundary', () => {
    const $ = cheerio.load(
      '<div><time>Oct 26, 2026</time><h3>Title</h3><script>var x = 1</script></div>',
    );
    expect(spacedText($('div').toArray())).toBe('Oct 26, 2026 Title');
    expect($('div').text()).toContain('2026Title'); // the cheerio behaviour we work around
  });
});

describe('looksLikeHeadline', () => {
  it.each([
    ['Introducing Muse Spark 1.1', true],
    ['How open models help robotics labs', true],
    ['Announcements', false],
    ['Learn More', false],
    ['Read more about our research', false],
    ['Learning to reason with small models', true],
    ['FEATURED Research July 9, 2026', false],
  ])('%s → %s', (text, expected) => {
    expect(looksLikeHeadline(text)).toBe(expected);
  });
});
