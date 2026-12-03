import { closeDb, clusters, getDb, runMigrations } from '@techpulse/core/db';
import { refreshCluster } from '@techpulse/core/pipeline';
import type { Category } from '@techpulse/core/shared';
import { addArticle, addCluster, addSource, resetDb } from '@techpulse/core/test';
import { eq } from 'drizzle-orm';
import { E2E_STORIES } from './stories.mjs';

interface StorySeed {
  title: string;
  category: Category;
  hoursOld: number;
  hot: number;
  whyHot: string[];
  outlets: { name: string; domain: string; title: string }[];
}

const SEEDS: StorySeed[] = [
  {
    title: E2E_STORIES.dots,
    category: 'AI & LLMs',
    hoursOld: 3,
    hot: 98,
    whyHot: ['Covered by 3 sources', '🔥 420 pts · 180 comments on HN'],
    outlets: [
      { name: 'TechCrunch', domain: 'techcrunch.com', title: E2E_STORIES.dots },
      { name: 'The Verge', domain: 'theverge.com', title: 'OpenAI’s Dots agent books trips' },
      { name: 'Engadget', domain: 'engadget.com', title: 'OpenAI launches the Dots agent' },
    ],
  },
  {
    title: E2E_STORIES.breach,
    category: 'Security',
    hoursOld: 5,
    hot: 80,
    whyHot: [],
    outlets: [
      { name: 'SecurityWeek', domain: 'securityweek.com', title: E2E_STORIES.breach },
      { name: 'The Record', domain: 'therecord.media', title: 'Hospital data breach hits 1.2M' },
    ],
  },
  {
    title: E2E_STORIES.model,
    category: 'Research',
    hoursOld: 8,
    hot: 60,
    whyHot: [],
    outlets: [{ name: 'arXiv', domain: 'arxiv.org', title: E2E_STORIES.model }],
  },
  {
    title: E2E_STORIES.graviton,
    category: 'Cloud & AWS',
    hoursOld: 10,
    hot: 40,
    whyHot: ['Official · from AWS'],
    outlets: [{ name: 'AWS', domain: 'aws.amazon.com', title: E2E_STORIES.graviton }],
  },
];

export async function seedE2E(databaseUrl: string): Promise<void> {
  await runMigrations(databaseUrl);
  await resetDb();
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000);
  const source = await addSource({ slug: 'e2e-wire', name: 'E2E Wire' });

  for (const s of SEEDS) {
    const at = hoursAgo(s.hoursOld);
    const cluster = await addCluster({
      title: s.title,
      category: s.category,
      firstSeenAt: at,
      lastUpdatedAt: at,
      classifiedAt: at,
      entities: s.category === 'AI & LLMs' ? ['OpenAI'] : [],
    });
    for (const o of s.outlets) {
      await addArticle(source, {
        title: o.title,
        clusterId: cluster.id,
        outlet: o.name,
        outletDomain: o.domain,
        url: `https://${o.domain}/e2e/${cluster.id.slice(0, 8)}`,
        excerpt: `${o.title}. A synthetic article written for the end-to-end tests of TechPulse.`,
        contentStatus: 'ok',
        publishedAt: at,
        fetchedAt: at,
      });
    }
    await getDb().transaction((tx) => refreshCluster(tx, cluster.id, at));
    await getDb()
      .update(clusters)
      .set({ hotScore: s.hot / 100, hotDisplay: s.hot, whyHot: s.whyHot })
      .where(eq(clusters.id, cluster.id));
  }
  await closeDb();
}
