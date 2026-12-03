import { sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import type { SummaryArticle, SummaryInput } from '../llm/prompts/summary';
import { plainText, truncateWords } from '../shared/format';

/**
 * What a summary is made from (SPEC §7.2): the extracted text of the 1–3 best member
 * articles (the representative first, then trusted outlets; exact duplicates dropped),
 * plus every outlet's headline. Internal only: article text never reaches the browser
 * except as the 3-sentence fallback below.
 */

const MAX_ARTICLES = 3;
const FIRST_ARTICLE_CHARS = 12_000;
const OTHER_ARTICLE_CHARS = 6_000;
const MAX_COVERAGE = 12;

type MemberRow = {
  outlet: string;
  title: string;
  excerpt: string | null;
  text: string | null;
  content_hash: string | null;
};

export interface LoadedSummaryInput extends SummaryInput {
  basis: 'articles' | 'headline';
}

export async function loadSummaryInput(clusterId: string): Promise<LoadedSummaryInput | null> {
  const db = getDb();
  const { rows: head } = await db.execute<{ title: string }>(
    sql`select title from clusters where id = ${clusterId}::uuid`,
  );
  if (!head[0]) return null;
  const { rows } = await db.execute<MemberRow>(sql`
    select coalesce(a.outlet, s.name) as outlet, a.title, a.excerpt,
           case when a.content_status = 'ok' then left(a.content_text, ${FIRST_ARTICLE_CHARS}) end as text,
           a.content_hash
    from articles a
    join sources s on s.id = a.source_id
    join clusters c on c.id = a.cluster_id
    where a.cluster_id = ${clusterId}::uuid
    order by (a.id = c.representative_article_id) desc, s.weight desc,
             length(a.content_text) desc nulls last, a.id asc
    limit 60`);

  const coverage: SummaryInput['coverage'] = [];
  const seenOutlets = new Set<string>();
  const articles: SummaryArticle[] = [];
  const seenHashes = new Set<string>();
  const excerpts: string[] = [];
  for (const r of rows) {
    const outletKey = r.outlet.toLowerCase();
    if (!seenOutlets.has(outletKey) && coverage.length < MAX_COVERAGE) {
      seenOutlets.add(outletKey);
      coverage.push({ outlet: r.outlet, title: r.title });
    }
    const text = r.text?.trim();
    if (
      text &&
      articles.length < MAX_ARTICLES &&
      !(r.content_hash && seenHashes.has(r.content_hash))
    ) {
      if (r.content_hash) seenHashes.add(r.content_hash);
      const max = articles.length === 0 ? FIRST_ARTICLE_CHARS : OTHER_ARTICLE_CHARS;
      articles.push({ outlet: r.outlet, title: r.title, text: text.slice(0, max) });
    }
    const excerpt = plainText(r.excerpt).trim();
    if (excerpt && excerpts.length < 3 && !excerpts.includes(excerpt)) {
      excerpts.push(truncateWords(excerpt, 60));
    }
  }
  return {
    title: head[0].title,
    coverage,
    articles,
    excerpts,
    basis: articles.length > 0 ? 'articles' : 'headline',
  };
}

const FALLBACK_SENTENCES = 3;
const FALLBACK_MAX_WORDS = 75;

/**
 * The "Quick excerpt" fallback (SPEC §7.2): the lead 3 sentences of the best article's
 * text, else its feed excerpt, else the headline.
 */
export function extractiveFallback(input: SummaryInput): string {
  const lead = input.articles[0]?.text;
  if (lead) {
    const sentences = lead
      .replace(/\s+/g, ' ')
      .trim()
      .split(/(?<=[.!?])\s+(?=["“'(\p{Lu}\p{N}])/u)
      .filter((s) => s.split(' ').length >= 4)
      .slice(0, FALLBACK_SENTENCES);
    if (sentences.length > 0) return truncateWords(sentences.join(' '), FALLBACK_MAX_WORDS);
  }
  return input.excerpts[0] ? truncateWords(input.excerpts[0], 40) : input.title;
}
