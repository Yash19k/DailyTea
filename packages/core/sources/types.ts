import type { Logger } from 'pino';
import type { Source, SourceConfigJson } from '../db/schema';
import type { Category } from '../shared/categories';
import type { Engagement, SourceType } from '../shared/domain';

/** A source as data (SPEC §3.2). Seeded into `sources`; the DB is the source of truth after. */
export interface SourceDefinition {
  /** Stable slug, stored as `sources.slug`. */
  id: string;
  name: string;
  type: SourceType;
  url: string;
  homepage?: string;
  defaultCategory: Category;
  /** 0.5–1.5 */
  weight: number;
  enabled: boolean;
  fetchEveryMinutes: number;
  maxItemsPerRun: number;
  config?: SourceConfigJson;
}

/** One normalized item from any fetcher, before canonicalization/upsert. */
export interface FetchedItem {
  /** Best known link to the original (publisher URL when known). */
  url: string;
  title: string;
  excerpt?: string | null;
  author?: string | null;
  imageUrl?: string | null;
  publishedAt?: Date | null;
  /** Publisher display name; defaults to the source name (or domain for aggregators). */
  outlet?: string | null;
  /** Publisher domain override (Google News items whose link is a Google redirect). */
  outletDomain?: string | null;
  engagement?: Engagement;
  /** Full text when the feed ships it (saves a page fetch). Internal only. */
  contentText?: string | null;
  /** Never fetch the page (Google redirect links, HN self posts…); cluster on title/excerpt. */
  noExtract?: boolean;
  /** Only attach engagement to an existing article; never create a new one. */
  onlyIfExists?: boolean;
  lang?: string | null;
}

export interface FetchContext {
  source: Source;
  now: Date;
  log: Logger;
}

export interface FetchResult {
  items: FetchedItem[];
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  /** Set when the source was deliberately not fetched (missing credentials, robots.txt). */
  skipped?: string;
  warnings?: string[];
}

export type Fetcher = (ctx: FetchContext) => Promise<FetchResult>;
