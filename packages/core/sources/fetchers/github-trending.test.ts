import { describe, expect, it } from 'vitest';
import { parseTrendingPage } from './github-trending';

const row = (repo: string, desc: string, lang: string | null, stars: string, today: string) => `
<article class="Box-row">
  <h2 class="h3 lh-condensed"><a href="/${repo}" class="Link">
    <span class="text-normal">${repo.split('/')[0]} /</span> ${repo.split('/')[1]}</a></h2>
  <p class="col-9 color-fg-muted my-1 pr-4">
     ${desc}
  </p>
  <div class="f6 color-fg-muted mt-2">
    ${lang ? `<span class="d-inline-block ml-0 mr-3"><span itemprop="programmingLanguage">${lang}</span></span>` : ''}
    <a href="/${repo}/stargazers" class="Link d-inline-block mr-3">${stars}</a>
    <a href="/${repo}/forks" class="Link d-inline-block mr-3">1,024</a>
    <span class="d-inline-block float-sm-right">${today} stars today</span>
  </div>
</article>`;

describe('parseTrendingPage', () => {
  it('parses repo, description, language, stars and stars today', () => {
    const html = `<div>${row('acme/rocket', 'A fast   rocket\n engine', 'Rust', '12,345', '1,234')}${row('solo/tool', '', null, '87', '9')}</div>`;
    expect(parseTrendingPage(html)).toEqual([
      {
        repo: 'acme/rocket',
        description: 'A fast rocket engine',
        language: 'Rust',
        stars: 12345,
        starsToday: 1234,
      },
      { repo: 'solo/tool', description: '', language: null, stars: 87, starsToday: 9 },
    ]);
  });

  it('ignores rows without a valid owner/repo link', () => {
    const html = `<article class="Box-row"><h2><a href="/sponsors/explore">Sponsor</a></h2></article>
      <article class="Box-row"><h2><a href="/acme">Just an owner</a></h2></article>
      <article class="Box-row"><h2><a href="/acme/rocket/issues">Deep link</a></h2></article>`;
    expect(parseTrendingPage(html)).toEqual([]);
  });
});
