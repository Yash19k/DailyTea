import { describe, expect, it } from 'vitest';
import {
  DIGEST_MAX_CHARS,
  digestText,
  escapeWhatsApp,
  escapeWhatsAppLines,
  shareLink,
  storyShareText,
  waMeUrl,
} from './whatsapp';

describe('escapeWhatsApp', () => {
  it('neutralizes formatting markers but keeps ordinary text', () => {
    expect(escapeWhatsApp('Rust *finally* ships ~async~ `traits`')).toBe(
      'Rust ∗finally∗ ships ∼async∼ ˋtraitsˋ',
    );
    expect(escapeWhatsApp('_Big_ news (_really_)')).toBe('ˍBigˍ news (ˍreallyˍ)');
  });

  it('leaves underscores inside words alone and collapses whitespace', () => {
    expect(escapeWhatsApp('  snake_case   wins\nagain ')).toBe('snake_case wins again');
    expect(escapeWhatsApp('C++ and C# at $1.5B')).toBe('C++ and C# at $1.5B');
  });

  it('splits blurbs into at most three escaped lines', () => {
    expect(escapeWhatsAppLines('one *a*\n\n two \nthree\nfour')).toEqual([
      'one ∗a∗',
      'two',
      'three',
    ]);
  });
});

describe('storyShareText', () => {
  it('renders the SPEC §9 single-story format', () => {
    const text = storyShareText({
      headline: 'OpenAI ships *Dots*, an agent that books travel',
      hook: 'It plans, books and rebooks trips on its own',
      bullets: [
        'Dots books flights and hotels.',
        'Free in the US first.',
        'A third bullet is dropped.',
      ],
      link: 'https://techcrunch.com/2026/12/03/openai-dots',
      sourceCount: 3,
    });
    expect(text).toMatchInlineSnapshot(`
      "🔥 *OpenAI ships ∗Dots∗, an agent that books travel*
      It plans, books and rebooks trips on its own

      • Dots books flights and hotels.
      • Free in the US first.

      🔗 https://techcrunch.com/2026/12/03/openai-dots
      _3 sources covering this · via TechPulse_"
    `);
  });

  it('leaves out the hook and bullets when a story has none yet', () => {
    const text = storyShareText({
      headline: 'Hospital chain reports a data breach',
      hook: null,
      bullets: [],
      link: 'https://example.com/breach',
      sourceCount: 1,
    });
    expect(text).toMatchInlineSnapshot(`
      "🔥 *Hospital chain reports a data breach*

      🔗 https://example.com/breach
      _1 source covering this · via TechPulse_"
    `);
  });

  it('opens WhatsApp with the message pre-filled', () => {
    const url = waMeUrl('🔥 *Hi* & bye');
    expect(url).toBe('https://wa.me/?text=%F0%9F%94%A5%20*Hi*%20%26%20bye');
    expect(decodeURIComponent(url.split('text=')[1]!)).toBe('🔥 *Hi* & bye');
  });

  it('links to the original or to our story page', () => {
    const story = { id: 'abc', url: 'https://outlet.example/a' };
    expect(shareLink(story, 'original', 'https://tp.example')).toBe('https://outlet.example/a');
    expect(shareLink(story, 'story', 'https://tp.example/')).toBe('https://tp.example/story/abc');
    expect(shareLink({ id: 'abc', url: '' }, 'original', 'https://tp.example')).toBe(
      'https://tp.example/story/abc',
    );
  });
});

describe('digestText', () => {
  const items = [
    {
      headline: 'Gemini 4 Live adds live translation for 70 languages',
      hook: 'Real-time translation in calls, on Android first',
      url: 'https://blog.google/gemini-4-live',
    },
    {
      headline: 'Amazon releases Ergo, its first open-weight model',
      hook: 'Apache-2.0 weights you can run on one GPU',
      url: 'https://aboutamazon.com/ergo',
    },
    {
      headline: 'NSA pushes post-quantum cryptography',
      hook: null,
      url: 'https://news.example/nsa-pq',
    },
  ];

  it('renders the SPEC §9 digest with our page first', () => {
    const text = digestText({
      siteUrl: 'https://techpulse.example',
      date: '2026-12-03',
      items,
      trending: ['Gemini 4', 'Ergo', 'post-quantum', 'ignored'],
    });
    expect(text.split('\n')[0]).toBe('https://techpulse.example/digest/2026-12-03');
    expect(text).toMatchInlineSnapshot(`
      "https://techpulse.example/digest/2026-12-03
      ☀️ *TechPulse · Top 5 for Thu, 3 Dec*

      *1. Gemini 4 Live adds live translation for 70 languages*
      Real-time translation in calls, on Android first
      https://blog.google/gemini-4-live

      *2. Amazon releases Ergo, its first open-weight model*
      Apache-2.0 weights you can run on one GPU
      https://aboutamazon.com/ergo

      *3. NSA pushes post-quantum cryptography*
      https://news.example/nsa-pq

      📈 Trending: Gemini 4 · Ergo · post-quantum"
    `);
  });

  it('stays within 1,500 characters by shortening hooks, then headlines', () => {
    const long = Array.from({ length: 5 }, (_, i) => ({
      headline: `Story ${i + 1}: ${'a very long headline about a major technology announcement '.repeat(3)}`,
      hook: 'word '.repeat(60).trim(),
      url: `https://news.example/${'path/'.repeat(10)}${i}`,
    }));
    const text = digestText({
      siteUrl: 'https://techpulse.example',
      date: '2026-12-03',
      items: long,
      trending: ['a', 'b', 'c'],
    });
    expect(text.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
    for (let i = 0; i < 5; i++)
      expect(text).toContain(`https://news.example/${'path/'.repeat(10)}${i}`);
    expect(text).toContain('📈 Trending: a · b · c');
  });

  it('keeps every hook whole when the digest is short enough', () => {
    const text = digestText({ siteUrl: 'https://t.example', date: '2026-12-03', items });
    expect(text).toContain('Apache-2.0 weights you can run on one GPU');
    expect(text).not.toContain('Trending');
    expect(text.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });
});
