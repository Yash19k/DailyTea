import {
  CATEGORY_SLUGS,
  DEFAULT_FEED_WINDOW,
  feedFiltersToQuery,
  type Category,
  type FeedFilters,
} from '@techpulse/core/shared';

/** URLs the UI links to (client-safe). */

export const storyPath = (id: string): string => `/story/${id}`;

export const faviconSrc = (domain: string): string =>
  `/api/favicon?d=${encodeURIComponent(domain)}`;

export const feedHref = (filters: FeedFilters): string => `/${feedFiltersToQuery(filters)}`;

export const categoryHref = (category: Category): string =>
  feedHref({ category: CATEGORY_SLUGS[category], window: DEFAULT_FEED_WINDOW, sort: 'hot' });

/** Entity pages look back a week: a company rarely makes news every day. */
export const entityHref = (entity: string): string =>
  feedHref({ entity, window: '7d', sort: 'hot' });

/** The feed's API URL for these filters and an optional cursor. */
export function feedApiUrl(filters: FeedFilters, cursor?: string | null): string {
  const params = new URLSearchParams(feedFiltersToQuery(filters).slice(1));
  if (cursor) params.set('cursor', cursor);
  const qs = params.toString();
  return qs ? `/api/feed?${qs}` : '/api/feed';
}
