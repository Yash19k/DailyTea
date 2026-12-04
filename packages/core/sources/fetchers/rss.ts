import { parseFeed } from '@rowanmanning/feed-parser';
import { plainText } from '../../shared/format';
import { httpGet } from '../../util/http';
import type { FetchedItem, Fetcher } from '../types';
import {
  aggregatorExcerpt,
  aggregatorTitle,
  cleanTitle,
  CONTENT_MAX_CHARS,
  FEED_FULLTEXT_MIN_CHARS,
  firstImageInHtml,
  isWithinAge,
  makeExcerpt,
  sanitizeDate,
} from './common';

export const FEED_ACCEPT =
  'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5';

/** RSS/Atom via @rowanmanning/feed-parser, with conditional GET. */
export const fetchRss: Fetcher = async ({ source, now }) => {
  const res = await httpGet(source.url, {
    accept: FEED_ACCEPT,
    etag: source.etag,
    lastModified: source.lastModified,
  });
  if (res.notModified) {
    return {
      items: [],
      notModified: true,
      etag: res.etag ?? source.etag,
      lastModified: res.lastModified ?? source.lastModified,
    };
  }

  const feed = parseFeed(res.body);
  const maxAgeHours =
    typeof source.config.maxAgeHours === 'number' ? source.config.maxAgeHours : 7 * 24;
  // Aggregators (Techmeme) link to their own pages: clean their headline, never extract.
  const aggregator = source.config.aggregator === true;
  const items: FetchedItem[] = [];

  for (const item of feed.items) {
    const url = item.url ?? (item.id && /^https?:\/\//.test(item.id) ? item.id : null);
    const cleaned = cleanTitle(item.title);
    const title = aggregator ? aggregatorTitle(cleaned) : cleaned;
    if (!url || !title) continue;
    const publishedAt = sanitizeDate(item.published ?? item.updated, now);
    if (!isWithinAge(publishedAt, now, maxAgeHours)) continue;

    const body = item.content ?? item.description;
    const bodyText = plainText(item.content);
    const image =
      item.image?.url ??
      item.media.find((m) => m.image)?.image ??
      item.media.find((m) => (m.type ?? '').startsWith('image/'))?.url ??
      firstImageInHtml(body);

    items.push({
      url,
      title,
      excerpt: aggregator
        ? aggregatorExcerpt(makeExcerpt(item.description ?? item.content))
        : makeExcerpt(item.description ?? item.content),
      author: item.authors[0]?.name ?? null,
      imageUrl: image ?? null,
      publishedAt,
      contentText:
        bodyText.length >= FEED_FULLTEXT_MIN_CHARS ? bodyText.slice(0, CONTENT_MAX_CHARS) : null,
      ...(aggregator ? { noExtract: true } : {}),
    });
  }

  return { items, etag: res.etag, lastModified: res.lastModified };
};
