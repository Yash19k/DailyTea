import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import type { Category } from '../shared/categories';
import type { DigestItem, DigestPostedVia } from '../shared/digest';
import type {
  ContentStatus,
  Engagement,
  HotComponents,
  PushPrefs,
  ReactionEmoji,
  ShareChannel,
  SourceRunStatus,
  SourceType,
  SummaryMode,
} from '../shared/domain';

/**
 * SPEC §4. All timestamps are timestamptz (stored UTC). Embedding width is fixed at 768
 * (EMBEDDING_DIM); changing it means a migration + re-embedding.
 */
export const EMBEDDING_DIMENSIONS = 768;

const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bigId = () => bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
const emptyTextArray = sql`'{}'::text[]`;

// ─── sources ──────────────────────────────────────────────────────────────────

export interface SourceConfigJson {
  /** Fetcher-specific settings (queries, sub-feeds, scrape selectors…). */
  [key: string]: unknown;
  /** Marks link aggregators: they add engagement/discovery, not coverage. */
  aggregator?: boolean;
  /** Brittle scrapers alert in admin when they parse 0 items. */
  brittle?: boolean;
  /** Keep at most N new items per IST day from this source. */
  maxPerDay?: number;
  /** Ignore items older than this many hours (huge feeds like OpenAI's). */
  maxAgeHours?: number;
  /** An AI lab's or company's own blog/newsroom ("Official · from {org}" chip). */
  official?: boolean;
  /** Display name of the organization behind an official source ("OpenAI"). */
  org?: string;
}

export const sources = pgTable('sources', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  type: text('type').$type<SourceType>().notNull(),
  url: text('url').notNull(),
  homepage: text('homepage'),
  defaultCategory: text('default_category').$type<Category>().notNull(),
  weight: real('weight').notNull().default(1),
  enabled: boolean('enabled').notNull().default(true),
  fetchEveryMinutes: integer('fetch_every_minutes').notNull().default(20),
  maxItemsPerRun: integer('max_items_per_run').notNull().default(50),
  etag: text('etag'),
  lastModified: text('last_modified'),
  lastFetchedAt: tstz('last_fetched_at'),
  lastStatus: text('last_status').$type<SourceRunStatus>(),
  lastError: text('last_error'),
  lastItemCount: integer('last_item_count'),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  disabledReason: text('disabled_reason'),
  config: jsonb('config').$type<SourceConfigJson>().notNull().default({}),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const sourceRuns = pgTable(
  'source_runs',
  {
    id: bigId(),
    sourceId: integer('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    startedAt: tstz('started_at').notNull().defaultNow(),
    finishedAt: tstz('finished_at'),
    status: text('status').$type<SourceRunStatus>().notNull(),
    itemsFound: integer('items_found').notNull().default(0),
    itemsNew: integer('items_new').notNull().default(0),
    durationMs: integer('duration_ms'),
    error: text('error'),
  },
  (t) => [index('source_runs_source_started_idx').on(t.sourceId, t.startedAt.desc())],
);

// ─── articles & clusters ──────────────────────────────────────────────────────

export const articles = pgTable(
  'articles',
  {
    id: bigId(),
    sourceId: integer('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    canonicalUrl: text('canonical_url').notNull().unique(),
    title: text('title').notNull(),
    excerpt: text('excerpt'),
    author: text('author'),
    imageUrl: text('image_url'),
    publishedAt: tstz('published_at'),
    fetchedAt: tstz('fetched_at').notNull().defaultNow(),
    /** Internal only — never served publicly (SPEC §8.3). */
    contentText: text('content_text'),
    contentStatus: text('content_status').$type<ContentStatus>().notNull().default('pending'),
    contentHash: text('content_hash'),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    clusterId: uuid('cluster_id').references((): AnyPgColumn => clusters.id, {
      onDelete: 'set null',
    }),
    engagement: jsonb('engagement').$type<Engagement>().notNull().default({}),
    lang: text('lang'),
    /** Publisher display name (Google News items carry the real publisher, not "Google News"). */
    outlet: text('outlet'),
    /** Publisher domain: "distinct sources" are counted by this, so TechCrunch + TechCrunch AI = 1. */
    outletDomain: text('outlet_domain'),
    /** Set when the pipeline (extract → embed → cluster) has finished with this article. */
    processedAt: tstz('processed_at'),
    processAttempts: smallint('process_attempts').notNull().default(0),
  },
  (t) => [
    index('articles_published_at_idx').on(t.publishedAt),
    index('articles_fetched_at_idx').on(t.fetchedAt),
    index('articles_cluster_id_idx').on(t.clusterId),
    index('articles_source_id_idx').on(t.sourceId),
    index('articles_outlet_domain_idx').on(t.outletDomain),
    index('articles_unprocessed_idx')
      .on(t.fetchedAt)
      .where(sql`processed_at is null`),
    index('articles_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

export const clusters = pgTable(
  'clusters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    representativeArticleId: bigint('representative_article_id', { mode: 'number' }).references(
      (): AnyPgColumn => articles.id,
      { onDelete: 'set null' },
    ),
    category: text('category').$type<Category>().notNull(),
    tags: text('tags').array().notNull().default(emptyTextArray),
    entities: text('entities').array().notNull().default(emptyTextArray),
    isPromotional: boolean('is_promotional').notNull().default(false),
    isTechRelevant: boolean('is_tech_relevant').notNull().default(true),
    lowSignal: boolean('low_signal').notNull().default(false),
    /** The LLM's 1–5 rating of how significant the story is (null until classified). */
    importance: smallint('importance'),
    firstSeenAt: tstz('first_seen_at').notNull().defaultNow(),
    lastUpdatedAt: tstz('last_updated_at').notNull().defaultNow(),
    /** Earliest member published_at (denormalised for ranking). */
    earliestPublishedAt: tstz('earliest_published_at'),
    sourceCount: integer('source_count').notNull().default(1),
    sourceIds: integer('source_ids')
      .array()
      .notNull()
      .default(sql`'{}'::int[]`),
    articleCount: integer('article_count').notNull().default(1),
    centroid: vector('centroid', { dimensions: EMBEDDING_DIMENSIONS }),
    hotScore: doublePrecision('hot_score').notNull().default(0),
    hotDisplay: smallint('hot_display').notNull().default(0),
    hotComponents: jsonb('hot_components').$type<HotComponents>().notNull().default({}),
    whyHot: text('why_hot').array().notNull().default(emptyTextArray),
    peakHotScore: doublePrecision('peak_hot_score').notNull().default(0),
    rankedAt: tstz('ranked_at'),
    shareScore: doublePrecision('share_score'),
    shareHook: text('share_hook'),
    llmScoredAt: tstz('llm_scored_at'),
    breakingAlertedAt: tstz('breaking_alerted_at'),
    /** Bumps when ≥3 new sources join since the last bump; keys the summary cache. */
    contentVersion: integer('content_version').notNull().default(1),
    versionSourceCount: integer('version_source_count').notNull().default(1),
    classifiedAt: tstz('classified_at'),
    classifyAttempts: smallint('classify_attempts').notNull().default(0),
    /** Cluster title + member titles + entities; feeds the full-text index. */
    searchText: text('search_text').notNull().default(''),
    searchTsv: tsvector('search_tsv').generatedAlwaysAs(
      sql`to_tsvector('english'::regconfig, coalesce(search_text, ''))`,
    ),
  },
  (t) => [
    index('clusters_hot_score_idx').on(t.hotScore.desc()),
    index('clusters_last_updated_idx').on(t.lastUpdatedAt),
    index('clusters_first_seen_idx').on(t.firstSeenAt),
    index('clusters_category_idx').on(t.category),
    index('clusters_unclassified_idx')
      .on(t.firstSeenAt)
      .where(sql`classified_at is null`),
    index('clusters_centroid_hnsw_idx').using('hnsw', t.centroid.op('vector_cosine_ops')),
    index('clusters_search_tsv_idx').using('gin', t.searchTsv),
    index('clusters_entities_idx').using('gin', t.entities),
  ],
);

/**
 * Clusters folded into another by the duplicate-merge pass. Old story links keep working:
 * /story/<from_id> redirects to <into_id>. Chains are collapsed to one hop on merge.
 */
export const clusterMerges = pgTable(
  'cluster_merges',
  {
    fromId: uuid('from_id').primaryKey(),
    intoId: uuid('into_id')
      .notNull()
      .references(() => clusters.id, { onDelete: 'cascade' }),
    mergedAt: tstz('merged_at').notNull().defaultNow(),
  },
  (t) => [index('cluster_merges_into_idx').on(t.intoId)],
);

// ─── summaries, picks, sharing, reactions ────────────────────────────────────

export const summaries = pgTable(
  'summaries',
  {
    id: bigId(),
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => clusters.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<SummaryMode>().notNull(),
    content: jsonb('content').notNull(),
    model: text('model').notNull(),
    contentVersion: integer('content_version').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('summaries_cluster_mode_version_uq').on(t.clusterId, t.mode, t.contentVersion),
  ],
);

export interface ShareRubric {
  novelty: number;
  impact: number;
  talkability: number;
  relevance: number;
  skipReason?: string | null;
  llm: boolean;
}

export const topPicks = pgTable(
  'top_picks',
  {
    id: bigId(),
    snapshotAt: tstz('snapshot_at').notNull(),
    rank: smallint('rank').notNull(),
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => clusters.id, { onDelete: 'cascade' }),
    shareScore: doublePrecision('share_score').notNull(),
    hook: text('hook'),
    rubric: jsonb('rubric').$type<ShareRubric>(),
  },
  (t) => [index('top_picks_snapshot_idx').on(t.snapshotAt.desc(), t.rank)],
);

export const shares = pgTable(
  'shares',
  {
    id: bigId(),
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => clusters.id, { onDelete: 'cascade' }),
    nickname: text('nickname'),
    deviceId: text('device_id'),
    channel: text('channel').$type<ShareChannel>().notNull(),
    sharedAt: tstz('shared_at').notNull().defaultNow(),
  },
  (t) => [
    index('shares_cluster_idx').on(t.clusterId),
    index('shares_shared_at_idx').on(t.sharedAt),
  ],
);

export const reactions = pgTable(
  'reactions',
  {
    id: bigId(),
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => clusters.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    nickname: text('nickname'),
    emoji: text('emoji').$type<ReactionEmoji>().notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('reactions_cluster_device_emoji_uq').on(t.clusterId, t.deviceId, t.emoji),
    index('reactions_created_idx').on(t.createdAt),
  ],
);

// ─── digest, trends, quiz ────────────────────────────────────────────────────

export type { DigestItem } from '../shared/digest';

export const digests = pgTable('digests', {
  id: bigId(),
  /** IST date, YYYY-MM-DD. */
  date: date('date', { mode: 'string' }).notNull().unique(),
  clusterIds: uuid('cluster_ids').array().notNull(),
  trendingTerms: text('trending_terms').array().notNull().default(emptyTextArray),
  items: jsonb('items').$type<DigestItem[]>().notNull().default([]),
  whatsappText: text('whatsapp_text').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  pushSentAt: tstz('push_sent_at'),
  postedVia: text('posted_via').$type<DigestPostedVia>(),
  postedAt: tstz('posted_at'),
});

export const entityCounts = pgTable(
  'entity_counts',
  {
    entity: text('entity').notNull(),
    hour: tstz('hour').notNull(),
    clusterCount: integer('cluster_count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entity, t.hour] }), index('entity_counts_hour_idx').on(t.hour)],
);

export const trends = pgTable(
  'trends',
  {
    id: bigId(),
    computedAt: tstz('computed_at').notNull(),
    entity: text('entity').notNull(),
    count24h: integer('count_24h').notNull(),
    baselineDaily: doublePrecision('baseline_daily').notNull(),
    risingScore: doublePrecision('rising_score').notNull(),
    isNew: boolean('is_new').notNull().default(false),
    sparkline: integer('sparkline').array().notNull(),
  },
  (t) => [index('trends_computed_idx').on(t.computedAt.desc(), t.risingScore.desc())],
);

export interface QuizQuestion {
  question: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  clusterId: string;
  supportingSentence: string;
  outlet?: string;
}

export const quizzes = pgTable('quizzes', {
  id: bigId(),
  /** Monday (IST) of the week the quiz covers, YYYY-MM-DD. */
  weekStart: date('week_start', { mode: 'string' }).notNull().unique(),
  questions: jsonb('questions').$type<QuizQuestion[]>().notNull(),
  model: text('model'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const quizAttempts = pgTable(
  'quiz_attempts',
  {
    id: bigId(),
    quizId: bigint('quiz_id', { mode: 'number' })
      .notNull()
      .references(() => quizzes.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    nickname: text('nickname'),
    score: smallint('score').notNull(),
    answers: jsonb('answers').$type<number[]>().notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('quiz_attempts_quiz_device_uq').on(t.quizId, t.deviceId)],
);

// ─── push, usage, ops ────────────────────────────────────────────────────────

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: bigId(),
  endpoint: text('endpoint').notNull().unique(),
  keys: jsonb('keys').$type<{ p256dh: string; auth: string }>().notNull(),
  prefs: jsonb('prefs')
    .$type<PushPrefs>()
    .notNull()
    .default({ digest: true, breaking: false, categories: [] }),
  deviceId: text('device_id'),
  isAdmin: boolean('is_admin').notNull().default(false),
  createdAt: tstz('created_at').notNull().defaultNow(),
  lastSuccessAt: tstz('last_success_at'),
  failures: integer('failures').notNull().default(0),
});

export const llmUsage = pgTable(
  'llm_usage',
  {
    /** IST date. */
    date: date('date', { mode: 'string' }).notNull(),
    feature: text('feature').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    calls: integer('calls').notNull().default(0),
    failures: integer('failures').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.date, t.feature, t.model] })],
);

export const jobRuns = pgTable(
  'job_runs',
  {
    id: bigId(),
    job: text('job').notNull(),
    startedAt: tstz('started_at').notNull().defaultNow(),
    finishedAt: tstz('finished_at'),
    status: text('status').$type<'running' | 'ok' | 'error' | 'skipped'>().notNull(),
    stats: jsonb('stats').$type<Record<string, unknown>>(),
    error: text('error'),
  },
  (t) => [
    index('job_runs_started_idx').on(t.startedAt.desc()),
    index('job_runs_job_started_idx').on(t.job, t.startedAt.desc()),
  ],
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: tstz('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

// ─── relations (for db.query.*) ──────────────────────────────────────────────

export const sourcesRelations = relations(sources, ({ many }) => ({
  articles: many(articles),
  runs: many(sourceRuns),
}));

export const sourceRunsRelations = relations(sourceRuns, ({ one }) => ({
  source: one(sources, { fields: [sourceRuns.sourceId], references: [sources.id] }),
}));

export const articlesRelations = relations(articles, ({ one }) => ({
  source: one(sources, { fields: [articles.sourceId], references: [sources.id] }),
  cluster: one(clusters, { fields: [articles.clusterId], references: [clusters.id] }),
}));

export const clustersRelations = relations(clusters, ({ many, one }) => ({
  articles: many(articles),
  representative: one(articles, {
    fields: [clusters.representativeArticleId],
    references: [articles.id],
  }),
  summaries: many(summaries),
  reactions: many(reactions),
  shares: many(shares),
}));

export const summariesRelations = relations(summaries, ({ one }) => ({
  cluster: one(clusters, { fields: [summaries.clusterId], references: [clusters.id] }),
}));

export const reactionsRelations = relations(reactions, ({ one }) => ({
  cluster: one(clusters, { fields: [reactions.clusterId], references: [clusters.id] }),
}));

export const sharesRelations = relations(shares, ({ one }) => ({
  cluster: one(clusters, { fields: [shares.clusterId], references: [clusters.id] }),
}));

export const topPicksRelations = relations(topPicks, ({ one }) => ({
  cluster: one(clusters, { fields: [topPicks.clusterId], references: [clusters.id] }),
}));

export const quizAttemptsRelations = relations(quizAttempts, ({ one }) => ({
  quiz: one(quizzes, { fields: [quizAttempts.quizId], references: [quizzes.id] }),
}));

// ─── row types ───────────────────────────────────────────────────────────────

export type Source = typeof sources.$inferSelect;
export type NewSource = typeof sources.$inferInsert;
export type SourceRun = typeof sourceRuns.$inferSelect;
export type Article = typeof articles.$inferSelect;
export type NewArticle = typeof articles.$inferInsert;
export type Cluster = typeof clusters.$inferSelect;
export type NewCluster = typeof clusters.$inferInsert;
export type ClusterMerge = typeof clusterMerges.$inferSelect;
export type Summary = typeof summaries.$inferSelect;
export type TopPick = typeof topPicks.$inferSelect;
export type Share = typeof shares.$inferSelect;
export type Reaction = typeof reactions.$inferSelect;
export type Digest = typeof digests.$inferSelect;
export type Trend = typeof trends.$inferSelect;
export type Quiz = typeof quizzes.$inferSelect;
export type QuizAttempt = typeof quizAttempts.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type JobRun = typeof jobRuns.$inferSelect;
