import { describe, expect, it } from 'vitest';
import {
  aggregatorExcerpt,
  aggregatorTitle,
  cleanTitle,
  firstImageInHtml,
  isWithinAge,
  makeExcerpt,
  parseHumanDate,
  sanitizeDate,
} from './common';

const NOW = new Date('2026-12-03T10:00:00Z');

describe('parseHumanDate', () => {
  it.each([
    ['Oct 26, 2026', '2026-10-26'],
    ['April 08, 2026', '2026-04-08'],
    ['Sept. 3, 2026', '2026-09-03'],
    ['Published July 9 2026 by the team', '2026-07-09'],
    ['2026-11-30', '2026-11-30'],
  ])('%s → %s (noon UTC)', (text, day) => {
    expect(parseHumanDate(text)?.toISOString()).toBe(`${day}T12:00:00.000Z`);
  });

  it('returns null when there is no date', () => {
    expect(parseHumanDate('Announcements')).toBeNull();
    expect(parseHumanDate(null)).toBeNull();
  });
});

describe('sanitizeDate', () => {
  it('clamps future dates to now and drops impossible ones', () => {
    expect(sanitizeDate('2027-01-01T00:00:00Z', NOW)).toEqual(NOW);
    expect(sanitizeDate('1999-12-31T00:00:00Z', NOW)).toBeNull();
    expect(sanitizeDate('garbage', NOW)).toBeNull();
    expect(sanitizeDate('', NOW)).toBeNull();
    expect(sanitizeDate('2026-12-03T10:30:00Z', NOW)?.toISOString()).toBe(
      '2026-12-03T10:30:00.000Z',
    ); // within 1h skew
  });
});

describe('isWithinAge', () => {
  it('honours maxAgeHours and treats missing values as within', () => {
    expect(isWithinAge(new Date('2026-12-02T11:00:00Z'), NOW, 24)).toBe(true);
    expect(isWithinAge(new Date('2026-12-02T09:00:00Z'), NOW, 24)).toBe(false);
    expect(isWithinAge(null, NOW, 24)).toBe(true);
    expect(isWithinAge(new Date('2020-01-01'), NOW)).toBe(true);
  });
});

describe('cleanTitle / makeExcerpt / firstImageInHtml', () => {
  it('strips HTML and entities', () => {
    expect(cleanTitle('<b>Apple&nbsp;&amp; Google</b>  team up')).toBe('Apple & Google team up');
    expect(makeExcerpt('<p>Hello <a href="#">world</a></p>')).toBe('Hello world');
    expect(makeExcerpt('   ')).toBeNull();
  });

  it('caps excerpts at 300 characters', () => {
    const excerpt = makeExcerpt('word '.repeat(200))!;
    expect(excerpt.length).toBeLessThanOrEqual(300);
    expect(excerpt.endsWith('…')).toBe(true);
  });

  it('only accepts absolute http(s) image URLs', () => {
    expect(firstImageInHtml('<p><img alt="" src="https://cdn.example.com/a.jpg"></p>')).toBe(
      'https://cdn.example.com/a.jpg',
    );
    expect(firstImageInHtml('<img src="/relative.png">')).toBeNull();
  });
});

describe('aggregator headlines (Techmeme)', () => {
  it('keeps the first clause and drops the trailing credit', () => {
    expect(
      aggregatorTitle(
        'F5 plans to acquire AI security startup Zenity for $750M; PitchBook: Zenity was valued at $300M (Assaf Gilead/Globes)',
      ),
    ).toBe('F5 plans to acquire AI security startup Zenity for $750M');
    expect(aggregatorTitle('OpenAI launches GPT-6 for all ChatGPT users (The Verge)')).toBe(
      'OpenAI launches GPT-6 for all ChatGPT users',
    );
  });

  it('keeps a short first clause together with the rest', () => {
    expect(
      aggregatorTitle('Sources: Apple plans foldable iPhone launch (Mark Gurman/Bloomberg)'),
    ).toBe('Sources: Apple plans foldable iPhone launch');
    expect(aggregatorTitle('Big news; Nvidia beats estimates again this quarter (Reuters)')).toBe(
      'Big news; Nvidia beats estimates again this quarter',
    );
  });

  it('leaves ordinary headlines alone', () => {
    expect(aggregatorTitle('Rust 2.0 is out')).toBe('Rust 2.0 is out');
  });

  it('drops the "Author / Publication:" opening of the excerpt', () => {
    expect(
      aggregatorExcerpt('Assaf Gilead / Globes : F5 is in advanced talks to buy Zenity.'),
    ).toBe('F5 is in advanced talks to buy Zenity.');
    expect(aggregatorExcerpt('No credit here: just text')).toBe('No credit here: just text');
    expect(aggregatorExcerpt(null)).toBeNull();
  });
});
