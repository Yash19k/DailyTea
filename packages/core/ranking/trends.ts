/**
 * Trend radar math (SPEC §11.3). Pure functions; the job in trends/ feeds them hourly
 * entity counts from the database.
 */

/** An entity needs at least this many stories in 24 h to show up at all. */
export const TREND_MIN_COUNT_24H = 2;
/** Days in the baseline and in the sparkline. */
export const TREND_BASELINE_DAYS = 7;

/**
 * rising = (count_24h − baseline_daily_7d) / sqrt(baseline_daily_7d + 1): how far today
 * sits above an entity's usual day, damped for entities that are always busy.
 */
export function risingScore(count24h: number, baselineDaily: number): number {
  return (count24h - baselineDaily) / Math.sqrt(baselineDaily + 1);
}

export interface EntityHourCount {
  entity: string;
  /** Start of the hour (UTC). */
  hour: Date;
  count: number;
}

export interface TrendRow {
  entity: string;
  count24h: number;
  baselineDaily: number;
  risingScore: number;
  isNew: boolean;
  /** Stories per day for the last 7 days, oldest first (the last one is the last 24 h). */
  sparkline: number[];
}

const DAY_MS = 86_400_000;

/**
 * Scores every entity from its hourly counts. `firstSeen` is when each entity first
 * appeared at all (it is "new" if that was within the baseline window). Entities below
 * TREND_MIN_COUNT_24H are dropped; the rest come back best first.
 */
export function computeTrendRows(
  counts: readonly EntityHourCount[],
  firstSeen: ReadonlyMap<string, Date>,
  now: Date,
): TrendRow[] {
  const days = new Map<string, number[]>();
  const baseline = new Map<string, number>();
  for (const c of counts) {
    const ageMs = now.getTime() - c.hour.getTime();
    if (ageMs < 0) continue;
    const day = Math.floor(ageMs / DAY_MS); // 0 = last 24 h
    if (day < TREND_BASELINE_DAYS) {
      const spark = days.get(c.entity) ?? new Array<number>(TREND_BASELINE_DAYS).fill(0);
      spark[TREND_BASELINE_DAYS - 1 - day]! += c.count;
      days.set(c.entity, spark);
    }
    // Baseline: the 7 days before the last 24 h.
    if (day >= 1 && day <= TREND_BASELINE_DAYS) {
      baseline.set(c.entity, (baseline.get(c.entity) ?? 0) + c.count);
    }
  }

  const rows: TrendRow[] = [];
  for (const [entity, sparkline] of days) {
    const count24h = sparkline[TREND_BASELINE_DAYS - 1]!;
    if (count24h < TREND_MIN_COUNT_24H) continue;
    const baselineDaily = (baseline.get(entity) ?? 0) / TREND_BASELINE_DAYS;
    const first = firstSeen.get(entity);
    rows.push({
      entity,
      count24h,
      baselineDaily: Math.round(baselineDaily * 100) / 100,
      risingScore: Math.round(risingScore(count24h, baselineDaily) * 1000) / 1000,
      isNew: first ? now.getTime() - first.getTime() <= TREND_BASELINE_DAYS * DAY_MS : true,
      sparkline,
    });
  }
  return rows.sort(
    (a, b) =>
      b.risingScore - a.risingScore || b.count24h - a.count24h || a.entity.localeCompare(b.entity),
  );
}
