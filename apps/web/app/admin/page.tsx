import {
  adminSources,
  getBotStatus,
  HEARTBEAT_STALE_MIN,
  llmUsageView,
  rankingPreview,
  recentJobRuns,
} from '@techpulse/core/admin';
import { DEFAULT_RANKING_WEIGHTS } from '@techpulse/core/ranking';
import { getSetting } from '@techpulse/core/settings';
import type { BotStatusView, JobRunView, LlmUsageView } from '@techpulse/core/shared';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { LogoutButton } from '@/components/admin/logout-button';
import { PurgeForm } from '@/components/admin/purge-form';
import { RankingSliders } from '@/components/admin/ranking-sliders';
import { RunButtons } from '@/components/admin/run-buttons';
import { SourcesTable } from '@/components/admin/sources-table';
import { TimeAgo } from '@/components/time-ago';
import { hasAdminSession } from '@/lib/admin-session';
import { cn } from '@/lib/utils';

export const metadata: Metadata = {
  title: 'Admin',
  robots: { index: false, follow: false },
};

/** /admin (SPEC §11.7): sources, ranking weights, LLM usage, jobs, the bot, purges. */
export default async function AdminPage() {
  if (!(await hasAdminSession())) redirect('/admin/login');
  const weights = await getSetting('ranking_weights');
  const [sources, usage, jobs, bot, preview] = await Promise.all([
    adminSources(),
    llmUsageView(),
    recentJobRuns(50),
    getBotStatus(),
    rankingPreview(weights),
  ]);

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Admin</h1>
        <LogoutButton />
      </div>
      <nav
        aria-label="Admin sections"
        className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted"
      >
        {[
          ['#jobs', 'Jobs'],
          ['#sources', 'Sources'],
          ['#ranking', 'Ranking'],
          ['#llm', 'LLM usage'],
          ['#bot', 'WhatsApp bot'],
          ['#purge', 'Purge'],
        ].map(([href, label]) => (
          <a key={href} href={href} className="underline-offset-2 hover:text-fg hover:underline">
            {label}
          </a>
        ))}
      </nav>

      <Section id="jobs" title="Jobs">
        <RunButtons />
        <JobLog jobs={jobs} />
      </Section>

      <Section id="sources" title="Sources">
        <SourcesTable sources={sources} />
      </Section>

      <Section id="ranking" title="Ranking weights">
        <RankingSliders initial={preview} defaults={{ ...DEFAULT_RANKING_WEIGHTS }} />
      </Section>

      <Section id="llm" title="LLM usage today">
        <UsageTable usage={usage} />
      </Section>

      <Section id="bot" title="WhatsApp bot">
        <BotPanel bot={bot} />
      </Section>

      <Section id="purge" title="Purge a nickname">
        <p className="mt-1 text-xs text-muted">
          Removes everything that nickname reacted with or marked as shared (any capitalisation).
        </p>
        <PurgeForm />
      </Section>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-9 scroll-mt-4">
      <h2 id={`${id}-title`} className="text-sm font-semibold tracking-wide uppercase">
        {title}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

const STATUS_CLASS: Record<JobRunView['status'], string> = {
  ok: 'text-ok',
  error: 'text-bad',
  running: 'text-accent-text',
  skipped: 'text-muted',
};

function duration(ms: number | null): string {
  if (ms === null) return '…';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 120_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}

/** The useful numbers of a run's stats, in one short line. */
function statsLine(stats: Record<string, unknown> | null): string {
  if (!stats) return '';
  return Object.entries(stats)
    .filter(
      ([k, v]) =>
        k !== 'durationMs' &&
        (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean'),
    )
    .slice(0, 6)
    .map(([k, v]) => `${k} ${String(v)}`)
    .join(' · ');
}

function JobLog({ jobs }: { jobs: JobRunView[] }) {
  const failed = jobs.filter((j) => j.status === 'error').length;
  return (
    <>
      <p className="mt-4 text-xs text-muted">
        Last {jobs.length} runs · {failed} failed
      </p>
      {jobs.length === 0 ? (
        <p className="mt-2 rounded-lg border border-dashed border-border p-5 text-sm text-muted">
          No job has run yet.
        </p>
      ) : (
        <div className="relative mt-2 max-h-[28rem] overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="sticky top-0 bg-surface-2 text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Job
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Started
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Took
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Result
                </th>
              </tr>
            </thead>
            <tbody data-job-log className="divide-y divide-border">
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="px-3 py-1.5 align-top font-mono text-xs whitespace-nowrap">
                    {j.job}
                  </td>
                  <td className="px-3 py-1.5 align-top text-xs whitespace-nowrap text-muted">
                    <TimeAgo iso={j.startedAt} />
                  </td>
                  <td className="px-3 py-1.5 align-top font-mono text-xs whitespace-nowrap">
                    {duration(j.durationMs)}
                  </td>
                  <td className="px-3 py-1.5 align-top text-xs">
                    <span className={cn('font-medium', STATUS_CLASS[j.status])}>{j.status}</span>
                    {j.error ? (
                      <span className="ml-2 line-clamp-2 text-bad" title={j.error}>
                        {j.error}
                      </span>
                    ) : (
                      <span className="ml-2 font-mono text-[11px] text-muted">
                        {statsLine(j.stats)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function UsageTable({ usage }: { usage: LlmUsageView }) {
  const pct = usage.dailyCap ? Math.min(100, Math.round((usage.total / usage.dailyCap) * 100)) : 0;
  return (
    <>
      <p className="mt-1 text-xs text-muted">
        {usage.date} (IST) · provider {usage.provider} · {usage.total} of {usage.dailyCap} calls
        across all features ({pct}%)
      </p>
      <div className="relative mt-3 overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-surface-2 text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Feature
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Calls / cap
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Failed
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Tokens in / out
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Models
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {usage.features.map((f) => {
              const share = f.cap ? Math.min(1, f.calls / f.cap) : 1;
              return (
                <tr key={f.feature} data-llm-feature={f.feature}>
                  <td className="px-3 py-2 font-mono text-xs">{f.feature}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div
                        role="meter"
                        aria-label={`${f.feature} calls against its cap`}
                        aria-valuemin={0}
                        aria-valuemax={f.cap}
                        aria-valuenow={f.calls}
                        className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2"
                      >
                        <div
                          className={cn(
                            'h-full',
                            share >= 0.9 ? 'bg-bad' : share >= 0.7 ? 'bg-warn' : 'bg-ok',
                          )}
                          style={{ width: `${Math.round(share * 100)}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs">
                        {f.calls} / {f.cap}
                      </span>
                    </div>
                  </td>
                  <td
                    className={cn(
                      'px-3 py-2 text-right font-mono text-xs',
                      f.failures && 'text-bad',
                    )}
                  >
                    {f.failures}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-muted">
                    {f.inputTokens.toLocaleString('en-IN')} /{' '}
                    {f.outputTokens.toLocaleString('en-IN')}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-muted">
                    {f.models.join(', ') || '–'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">
        Every request counts, failed ones too. Caps live in settings (llm_caps); the daily cap is
        LLM_DAILY_CALL_CAP.
      </p>
    </>
  );
}

const BOT_LABEL: Record<string, string> = {
  starting: 'Starting',
  qr: 'Waiting for the QR scan',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  logged_out: 'Logged out: re-scan the QR',
};

function BotPanel({ bot }: { bot: BotStatusView }) {
  const s = bot.status;
  if (!s) {
    return (
      <p className="mt-1 rounded-lg border border-dashed border-border p-4 text-sm text-muted">
        {bot.enabled
          ? 'ENABLE_WA_BOT is on, but the bot has never reported. Start services/wa-bot and check its logs.'
          : 'Off (ENABLE_WA_BOT=false). The group gets the digest through the one-tap Send button; see services/wa-bot/README.md to automate it.'}
      </p>
    );
  }
  const bad = bot.stale || s.state === 'logged_out';
  return (
    <div className="mt-1 rounded-lg border border-border bg-surface p-4 text-sm">
      <p className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn(
            'size-2 rounded-full',
            bad ? 'bg-bad' : s.state === 'connected' ? 'bg-ok' : 'bg-warn',
          )}
        />
        <span className="font-medium">
          {bot.stale
            ? `No report for over ${HEARTBEAT_STALE_MIN} min`
            : (BOT_LABEL[s.state] ?? s.state)}
        </span>
      </p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted">Last report</dt>
        <dd>
          <TimeAgo iso={s.at} /> ({BOT_LABEL[s.state] ?? s.state} since <TimeAgo iso={s.since} />)
        </dd>
        <dt className="text-muted">Last posted digest</dt>
        <dd className="font-mono">{s.lastPostedDate ?? '–'}</dd>
        <dt className="text-muted">Group</dt>
        <dd>{s.groupConfigured ? 'WA_GROUP_JID set' : 'WA_GROUP_JID not set'}</dd>
        {s.detail && (
          <>
            <dt className="text-muted">Detail</dt>
            <dd className="break-words">{s.detail}</dd>
          </>
        )}
        {s.version && (
          <>
            <dt className="text-muted">Version</dt>
            <dd className="font-mono">{s.version}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
