import type { Category } from './categories';

/** Client-safe digest types (SPEC §11.1). */

/** One story in a daily digest (stored in `digests.items`). */
export interface DigestItem {
  clusterId: string;
  title: string;
  hook: string | null;
  /** What the message links to (SHARE_LINK_TARGET): the original article or our story page. */
  url: string;
  storyUrl: string;
  sourceCount: number;
  category: Category;
}

/**
 * `stored`: built by the digest job (or materialized when it was posted).
 * `preview`: today's digest isn't built yet; this is what the current Top 5 would give.
 */
export type DigestStatus = 'stored' | 'preview';

export type DigestPostedVia = 'manual' | 'bot';

export interface DigestView {
  /** IST date, `YYYY-MM-DD`. */
  date: string;
  status: DigestStatus;
  items: DigestItem[];
  trendingTerms: string[];
  /** The WhatsApp message (≤ 1,500 characters), ready to send. */
  whatsappText: string;
  updatedAt: string | null;
  postedAt: string | null;
  postedVia: DigestPostedVia | null;
}

/** A row of the digest archive. */
export interface DigestListItem {
  date: string;
  titles: string[];
  postedAt: string | null;
  postedVia: DigestPostedVia | null;
}
