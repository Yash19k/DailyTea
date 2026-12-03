import {
  closeDb,
  clusters,
  getDb,
  quizzes,
  runMigrations,
  summaries,
  topPicks,
  trends,
} from '@techpulse/core/db';
import { refreshCluster } from '@techpulse/core/pipeline';
import { weekStartOf, type Category } from '@techpulse/core/shared';
import { addArticle, addCluster, addSource, resetDb } from '@techpulse/core/test';
import { eq } from 'drizzle-orm';
import {
  E2E_DOTS_TLDR,
  E2E_HOOKS,
  E2E_QUIZ,
  E2E_STORIES,
  E2E_TRENDS,
  type E2EStory,
} from './stories.mjs';

interface StorySeed {
  key: E2EStory;
  title: string;
  category: Category;
  hoursOld: number;
  hot: number;
  whyHot: string[];
  outlets: { name: string; domain: string; title: string }[];
}

const SEEDS: StorySeed[] = [
  {
    key: 'dots',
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
    key: 'breach',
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
    key: 'model',
    title: E2E_STORIES.model,
    category: 'Research',
    hoursOld: 8,
    hot: 60,
    whyHot: [],
    outlets: [{ name: 'arXiv', domain: 'arxiv.org', title: E2E_STORIES.model }],
  },
  {
    key: 'graviton',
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
  const ids = new Map<E2EStory, string>();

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
      .set({
        hotScore: s.hot / 100,
        hotDisplay: s.hot,
        whyHot: s.whyHot,
        shareHook: E2E_HOOKS[s.key],
      })
      .where(eq(clusters.id, cluster.id));
    ids.set(s.key, cluster.id);
  }

  // Today's Top 5 as the share picker would save it (a minute ago, so it is "today").
  const snapshotAt = new Date(now - 60_000);
  await getDb()
    .insert(topPicks)
    .values(
      SEEDS.map((s, i) => ({
        snapshotAt,
        rank: i + 1,
        clusterId: ids.get(s.key)!,
        shareScore: s.hot / 100,
        hook: E2E_HOOKS[s.key],
        rubric: {
          novelty: 7,
          impact: 7,
          talkability: 7,
          relevance: 7,
          skipReason: null,
          llm: true,
        },
      })),
    );

  // A cached TL;DR for Dots: the share message takes its first two bullets.
  const dotsId = ids.get('dots')!;
  const [dots] = await getDb()
    .select({ version: clusters.contentVersion })
    .from(clusters)
    .where(eq(clusters.id, dotsId));
  await getDb()
    .insert(summaries)
    .values({
      clusterId: dotsId,
      mode: 'tldr',
      content: { basis: 'articles', data: E2E_DOTS_TLDR },
      model: 'e2e-seed',
      contentVersion: dots!.version,
      createdAt: new Date(now - 120_000),
    });
  // This week's quiz (the questions name seeded stories) and a rising-trends snapshot.
  await getDb()
    .insert(quizzes)
    .values({
      weekStart: weekStartOf(new Date(now)),
      model: 'e2e-seed',
      questions: E2E_QUIZ.map((q) => ({
        question: q.question,
        options: [...q.options] as [string, string, string, string],
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        clusterId: ids.get(q.story)!,
        supportingSentence: q.supportingSentence,
        outlet: 'E2E Wire',
      })),
    });
  await getDb()
    .insert(trends)
    .values(
      E2E_TRENDS.map((t) => ({
        computedAt: new Date(now - 10 * 60_000),
        entity: t.entity,
        count24h: t.count24h,
        baselineDaily: t.baselineDaily,
        risingScore: t.risingScore,
        isNew: t.baselineDaily === 0,
        sparkline: [...t.sparkline],
      })),
    );
  await closeDb();
}
