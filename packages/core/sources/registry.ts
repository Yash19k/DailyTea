import type { SourceType } from '../shared/domain';
import { fetchBluesky } from './fetchers/bluesky';
import { fetchGithubTrending } from './fetchers/github-trending';
import { fetchGoogleNews } from './fetchers/google-news';
import { fetchHackerNews } from './fetchers/hn';
import { fetchHfPapers } from './fetchers/hf-papers';
import { fetchJsonApi } from './fetchers/json-api';
import { fetchRss } from './fetchers/rss';
import { fetchScrapeList } from './fetchers/scrape-list';
import type { Fetcher } from './types';

/** One fetcher per source type. To add a source type (e.g. a future `x`), add it here. */
export const FETCHERS: Record<SourceType, Fetcher> = {
  rss: fetchRss,
  scrape_list: fetchScrapeList,
  hn: fetchHackerNews,
  bluesky: fetchBluesky,
  hf_papers: fetchHfPapers,
  github_trending: fetchGithubTrending,
  google_news: fetchGoogleNews,
  json_api: fetchJsonApi,
};

/** Source types whose items are links to other people's articles (engagement, not coverage). */
export const AGGREGATOR_TYPES: ReadonlySet<SourceType> = new Set(['hn', 'bluesky']);

export function isAggregatorSource(source: {
  type: SourceType;
  config: Record<string, unknown>;
}): boolean {
  return AGGREGATOR_TYPES.has(source.type) || source.config.aggregator === true;
}
