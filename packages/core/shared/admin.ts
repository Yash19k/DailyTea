import type { Category } from './categories';
import type { SourceRunStatus, SourceType } from './domain';

/**
 * What /admin shows (SPEC §11.7): view types and labels shared by the admin services in
 * core/admin and the admin page's client components.
 */

// ── ranking weights ───────────────────────────────────────────────────────────

export interface RankingWeights {
  coverage: number;
  engagement: number;
  authority: number;
  momentum: number;
  importance: number;
  gravity: number;
}

export const RANKING_WEIGHT_FIELDS: ReadonlyArray<{
  key: keyof RankingWeights;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}> = [
  {
    key: 'coverage',
    label: 'Coverage',
    hint: 'ln(outlets covering it)',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'engagement',
    label: 'Engagement',
    hint: 'HN points, Bluesky, stars, upvotes',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'authority',
    label: 'Authority',
    hint: 'source weights above 1.0',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'momentum',
    label: 'Momentum',
    hint: 'outlets joining in the last 2 h',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'importance',
    label: 'Importance',
    hint: 'the AI’s 1–5 rating of how big the story is',
    min: 0,
    max: 5,
    step: 0.05,
  },
  {
    key: 'gravity',
    label: 'Gravity',
    hint: 'how fast age pulls a story down',
    min: 0.5,
    max: 3,
    step: 0.05,
  },
];

export interface PreviewItem {
  id: string;
  title: string;
  category: Category;
  sourceCount: number;
  hotScore: number;
  whyHot: string[];
  /** 1-based place under the saved weights; null when outside their top 50. */
  savedRank: number | null;
}

export interface RankingPreview {
  weights: RankingWeights;
  saved: RankingWeights;
  /** Stories scored (the 48 h window). */
  considered: number;
  top: PreviewItem[];
}

// ── sources ───────────────────────────────────────────────────────────────────

export type AdminSourceState = 'ok' | 'warn' | 'down' | 'off';

export interface AdminSource {
  id: number;
  slug: string;
  name: string;
  type: SourceType;
  homepage: string | null;
  weight: number;
  enabled: boolean;
  fetchEveryMinutes: number;
  lastFetchedAt: string | null;
  lastStatus: SourceRunStatus | null;
  lastItemCount: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  disabledReason: string | null;
  /** scrape_list pages: parsing can break when the site changes. */
  brittle: boolean;
  runs24h: number;
  failures24h: number;
  articles24h: number;
  state: AdminSourceState;
  /** Why the state isn't "ok", in a few words. */
  note: string | null;
}

/** SPEC §3.1: source weights run 0.5–1.5. */
export const SOURCE_WEIGHT_MIN = 0.5;
export const SOURCE_WEIGHT_MAX = 1.5;

// ── LLM usage ─────────────────────────────────────────────────────────────────

export interface FeatureUsage {
  feature: string;
  calls: number;
  failures: number;
  cap: number;
  inputTokens: number;
  outputTokens: number;
  models: string[];
}

export interface LlmUsageView {
  /** IST date. */
  date: string;
  provider: string;
  total: number;
  dailyCap: number;
  features: FeatureUsage[];
}

// ── jobs ──────────────────────────────────────────────────────────────────────

export interface JobRunView {
  id: number;
  job: string;
  status: 'running' | 'ok' | 'error' | 'skipped';
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  stats: Record<string, unknown> | null;
  error: string | null;
}

export const ADMIN_ACTION_INFO = {
  ingest: {
    label: 'Run ingest now',
    hint: 'Fetch every enabled source, then process the new articles',
  },
  top5: { label: 'Rebuild Top 5', hint: 'Pick the five stories to share again (one LLM call)' },
  digest: {
    label: 'Rebuild digest',
    hint: "Rebuild today's digest from the current Top 5 (no push; a posted digest stays)",
  },
  quiz: {
    label: 'Regenerate quiz',
    hint: "Write this week's quiz again (its leaderboard starts over)",
  },
  rank: { label: 'Re-rank now', hint: 'Score every story with the saved weights' },
} as const;

export type AdminAction = keyof typeof ADMIN_ACTION_INFO;

export const ADMIN_ACTION_ORDER: readonly AdminAction[] = ['ingest', 'top5', 'digest', 'quiz'];

export interface TriggerResult {
  action: AdminAction;
  mode: 'remote' | 'local';
  jobs: string[];
}

// ── WhatsApp bot ──────────────────────────────────────────────────────────────

export const BOT_STATES = ['starting', 'qr', 'connected', 'reconnecting', 'logged_out'] as const;
export type BotState = (typeof BOT_STATES)[number];

export interface BotReport {
  state: BotState;
  detail?: string | null;
  /** The last digest date (IST) the bot posted. */
  lastPostedDate?: string | null;
  groupConfigured?: boolean;
  version?: string | null;
}

export interface BotStatus extends BotReport {
  at: string;
  /** When the current state began. */
  since: string;
}

export interface BotStatusView {
  /** ENABLE_WA_BOT as this server sees it. */
  enabled: boolean;
  status: BotStatus | null;
  /** No report for a while: the bot (or its machine) is probably down. */
  stale: boolean;
}
