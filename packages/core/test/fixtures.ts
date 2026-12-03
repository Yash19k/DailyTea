import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import {
  articles,
  clusters,
  EMBEDDING_DIMENSIONS,
  sources,
  type Article,
  type Cluster,
  type NewArticle,
  type NewCluster,
  type NewSource,
  type Source,
} from '../db/schema';

/** Row builders for integration tests (synthetic data only). */

export async function addSource(
  values: Partial<NewSource> & Pick<NewSource, 'slug'>,
): Promise<Source> {
  const [row] = await getDb()
    .insert(sources)
    .values({
      name: values.slug,
      type: 'rss',
      url: `https://${values.slug}.example.com/feed`,
      defaultCategory: 'AI & LLMs',
      ...values,
    })
    .returning();
  return row!;
}

let seq = 0;

export async function addArticle(
  source: Source,
  values: Partial<NewArticle> & Pick<NewArticle, 'title'>,
): Promise<Article> {
  seq++;
  const domain = values.outletDomain ?? 'news.example.com';
  const url = values.url ?? `https://${domain}/story-${seq}`;
  const [row] = await getDb()
    .insert(articles)
    .values({ sourceId: source.id, url, canonicalUrl: url, outletDomain: domain, ...values })
    .returning();
  return row!;
}

export async function addCluster(
  values: Partial<NewCluster> & Pick<NewCluster, 'title'>,
): Promise<Cluster> {
  const [row] = await getDb()
    .insert(clusters)
    .values({ category: 'AI & LLMs', ...values })
    .returning();
  return row!;
}

/** Unit vector with the given non-zero components ({ index: value }). */
export function unitVector(components: Record<number, number>): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const [i, x] of Object.entries(components)) v[Number(i)] = x;
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

let storySeq = 0;

/**
 * A displayable story: a cluster plus one representative article from `source`
 * (`firstSeenAt` defaults to 2 h before `now`).
 */
export async function addStory(
  source: Source,
  title: string,
  o: {
    now?: Date;
    hoursOld?: number;
    cluster?: Partial<NewCluster>;
    article?: Partial<NewArticle>;
  } = {},
): Promise<Cluster> {
  storySeq++;
  const now = o.now ?? new Date();
  const at = new Date(now.getTime() - (o.hoursOld ?? 2) * 3_600_000);
  const c = await addCluster({
    title,
    firstSeenAt: at,
    earliestPublishedAt: at,
    lastUpdatedAt: at,
    sourceCount: 1,
    searchText: title,
    ...o.cluster,
  });
  const a = await addArticle(source, {
    title,
    clusterId: c.id,
    outletDomain: `outlet${storySeq}.example.com`,
    outlet: `Outlet ${storySeq}`,
    publishedAt: at,
    fetchedAt: at,
    excerpt: `${title}: what happened.`,
    ...o.article,
  });
  const [row] = await getDb()
    .update(clusters)
    .set({ representativeArticleId: a.id })
    .where(eq(clusters.id, c.id))
    .returning();
  return row!;
}
