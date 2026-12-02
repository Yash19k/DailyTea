import * as cheerio from 'cheerio';
import { httpGet } from '../../util/http';
import { isAllowedByRobots } from '../../util/robots';
import type { FetchedItem, Fetcher } from '../types';
import { num, truncateTitle } from './scrape-helpers';

/**
 * GitHub Trending (daily, plus /python and /typescript). Engagement = stars today;
 * keeps the top N repos by stars today. Pages are crawled, so robots.txt applies.
 */

export interface TrendingRepo {
  repo: string; // owner/name
  description: string;
  language: string | null;
  stars: number;
  starsToday: number;
}

/** Top-level GitHub paths that are features, not users/orgs. */
const RESERVED_OWNERS = new Set([
  'about',
  'apps',
  'collections',
  'customer-stories',
  'enterprise',
  'explore',
  'features',
  'login',
  'marketplace',
  'orgs',
  'pricing',
  'readme',
  'security',
  'settings',
  'site',
  'sponsors',
  'topics',
  'trending',
]);

export function parseTrendingPage(html: string): TrendingRepo[] {
  const $ = cheerio.load(html);
  const repos: TrendingRepo[] = [];
  $('article.Box-row').each((_, el) => {
    const row = $(el);
    const href = row.find('h2 a').attr('href') ?? '';
    const repo = href.replace(/^\//, '').trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || RESERVED_OWNERS.has(repo.split('/')[0]!.toLowerCase()))
      return;
    const todayText = row.find('span.d-inline-block.float-sm-right').text();
    repos.push({
      repo,
      description: row.find('p').first().text().replace(/\s+/g, ' ').trim(),
      language: row.find('[itemprop=programmingLanguage]').text().trim() || null,
      stars: num(row.find('a[href$="/stargazers"]').first().text()),
      starsToday: num(/([\d,]+)/.exec(todayText)?.[1]),
    });
  });
  return repos;
}

export const fetchGithubTrending: Fetcher = async ({ source, log }) => {
  const pages = Array.isArray(source.config.pages)
    ? (source.config.pages as string[])
    : [source.url];
  const topN = typeof source.config.topN === 'number' ? source.config.topN : 10;
  const byRepo = new Map<string, TrendingRepo>();
  const warnings: string[] = [];
  let fetched = 0;

  for (const page of pages) {
    if (!(await isAllowedByRobots(page))) {
      warnings.push(`robots.txt disallows ${page}`);
      continue;
    }
    try {
      const res = await httpGet(page, { accept: 'text/html' });
      fetched++;
      for (const r of parseTrendingPage(res.body)) {
        const prev = byRepo.get(r.repo.toLowerCase());
        if (!prev || r.starsToday > prev.starsToday) byRepo.set(r.repo.toLowerCase(), r);
      }
    } catch (err) {
      log.warn({ err, page }, 'trending page failed');
      warnings.push(`failed ${page}`);
    }
  }
  if (fetched === 0) {
    if (warnings.every((w) => w.startsWith('robots')))
      return { items: [], skipped: warnings.join('; ') };
    throw new Error(`GitHub Trending: all pages failed (${warnings.join('; ')})`);
  }

  const items: FetchedItem[] = [...byRepo.values()]
    .sort((a, b) => b.starsToday - a.starsToday)
    .slice(0, topN)
    .map((r) => ({
      url: `https://github.com/${r.repo}`,
      title: truncateTitle(r.description ? `${r.repo}: ${r.description}` : r.repo),
      excerpt: r.description || null,
      outlet: 'GitHub',
      outletDomain: 'github.com',
      // Trending is "today's" news; first sighting is the publish time.
      publishedAt: null,
      engagement: {
        gh: { starsToday: r.starsToday, stars: r.stars, repo: r.repo, language: r.language },
      },
      // Repo pages are not articles; the description is all we summarize from.
      noExtract: true,
    }));
  return { items, warnings };
};
