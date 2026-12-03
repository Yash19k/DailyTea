'use client';

import {
  EXCERPT_SUMMARY_LABEL,
  HEADLINE_ONLY_NOTE,
  PANEL_SUMMARY_MODES,
  SUMMARY_TAB_LABELS,
  WHY_LABELS,
  type AiSummary,
  type PanelSummaryMode,
  type SummaryView,
} from '@techpulse/core/shared';
import { useQuery } from '@tanstack/react-query';
import { RotateCw, Sparkles } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { ApiRequestError, postJson } from '@/lib/client-api';
import { cn } from '@/lib/utils';
import { ExternalLink } from './external-link';

/**
 * AI summary tabs (SPEC §7, §8.3): TL;DR · Simple · Why it matters · Key terms. A tab is
 * fetched (cache-first on the server) only when someone opens it, so page views never cost
 * LLM calls; `autoLoad` fetches the TL;DR at once (the card's Summarize button is the tap).
 * Arrow keys move between tabs without opening them (manual activation) for the same reason.
 */
export function SummaryPanel({
  storyId,
  url,
  initial = [],
  autoLoad = false,
  id,
  className,
}: {
  storyId: string;
  url: string;
  /** Summaries the server already had (story page). */
  initial?: readonly AiSummary[];
  autoLoad?: boolean;
  id?: string;
  className?: string;
}) {
  const baseId = useId();
  const [mode, setMode] = useState<PanelSummaryMode>('tldr');
  const [requested, setRequested] = useState<ReadonlySet<PanelSummaryMode>>(
    () => new Set(autoLoad ? (['tldr'] as const) : []),
  );
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const cached = initial.find((s) => s.mode === mode);

  const query = useQuery({
    queryKey: ['summary', storyId, mode],
    queryFn: ({ signal }) =>
      postJson<SummaryView>(`/api/story/${storyId}/summary`, { mode }, signal),
    enabled: requested.has(mode),
    initialData: cached,
    staleTime: Infinity, // one summary per content version
    retry: (count, err) => count < 1 && !(err instanceof ApiRequestError && err.status < 500),
  });

  const open = (next: PanelSummaryMode) => {
    setMode(next);
    setRequested((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  };

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = PANEL_SUMMARY_MODES.length - 1;
    const target =
      e.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : e.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (target === null) return;
    e.preventDefault();
    tabs.current[target]?.focus();
  }

  const panelId = `${baseId}-panel`;
  const tabId = (m: PanelSummaryMode) => `${baseId}-tab-${m}`;

  return (
    <div id={id} data-summary className={cn('rounded-lg border border-border bg-bg/40', className)}>
      <div
        role="tablist"
        aria-label="AI summary"
        className="no-scrollbar relative flex gap-1 overflow-x-auto border-b border-border px-1.5 pt-1"
      >
        {PANEL_SUMMARY_MODES.map((m, i) => (
          <button
            key={m}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={tabId(m)}
            aria-selected={m === mode}
            aria-controls={panelId}
            tabIndex={m === mode ? 0 : -1}
            data-summary-tab={m}
            onClick={() => open(m)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={cn(
              '-mb-px min-h-9 shrink-0 border-b-2 px-2.5 text-xs font-medium',
              m === mode ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {SUMMARY_TAB_LABELS[m]}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={tabId(mode)}
        aria-busy={query.fetchStatus === 'fetching'}
        data-summary-panel={mode}
        className="p-3"
      >
        {query.data ? (
          <SummaryBody view={query.data} url={url} onRetry={() => void query.refetch()} />
        ) : query.isError ? (
          <div role="alert" className="text-sm">
            <p className="text-bad">{query.error.message}</p>
            {!(query.error instanceof ApiRequestError && query.error.status === 429) && (
              <RetryButton onClick={() => void query.refetch()}>Try again</RetryButton>
            )}
          </div>
        ) : query.fetchStatus === 'fetching' ? (
          <SummarySkeleton />
        ) : (
          <button
            type="button"
            data-summarize-start
            onClick={() => open(mode)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-surface-2"
          >
            <Sparkles aria-hidden className="size-4 text-accent-text" />
            Summarize with AI
          </button>
        )}
      </div>
    </div>
  );
}

function RetryButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted ring-1 ring-border hover:text-fg"
    >
      <RotateCw aria-hidden className="size-3.5" />
      {children}
    </button>
  );
}

function SummaryBody({
  view,
  url,
  onRetry,
}: {
  view: SummaryView;
  url: string;
  onRetry: () => void;
}) {
  if (view.kind === 'excerpt') {
    return (
      <div data-summary-kind="excerpt">
        <p className="text-xs font-medium text-muted">{EXCERPT_SUMMARY_LABEL}</p>
        <p className="mt-1.5 text-sm leading-relaxed">{view.text}</p>
        <RetryButton onClick={onRetry}>Try the AI summary again</RetryButton>
      </div>
    );
  }
  return (
    <div data-summary-kind="ai">
      {view.basis === 'headline' && (
        <p className="mb-1.5 text-xs text-muted">{HEADLINE_ONLY_NOTE}</p>
      )}
      <AiContent summary={view} />
      <p data-summary-label className="mt-3 text-[11px] text-muted">
        AI summary · can contain mistakes ·{' '}
        {url ? (
          <ExternalLink href={url} icon={false} className="underline hover:text-fg">
            read the original
          </ExternalLink>
        ) : (
          'read the original'
        )}
      </p>
    </div>
  );
}

function AiContent({ summary }: { summary: AiSummary }) {
  switch (summary.mode) {
    case 'tldr':
      return (
        <>
          <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed marker:text-muted">
            {summary.content.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed">
            <span className="font-medium">Bottom line:</span> {summary.content.bottomLine}
          </p>
        </>
      );
    case 'simple':
      return <p className="text-sm leading-relaxed">{summary.content.text}</p>;
    case 'why':
      return (
        <dl className="space-y-2 text-sm leading-relaxed">
          {(Object.keys(WHY_LABELS) as Array<keyof typeof WHY_LABELS>).map((k) => (
            <div key={k}>
              <dt className="text-xs font-medium text-muted">{WHY_LABELS[k]}</dt>
              <dd>{summary.content[k]}</dd>
            </div>
          ))}
        </dl>
      );
    case 'terms':
      return summary.content.terms.length > 0 ? (
        <dl className="space-y-2 text-sm leading-relaxed">
          {summary.content.terms.map((t) => (
            <div key={t.term}>
              <dt className="font-medium">{t.term}</dt>
              <dd className="text-muted">{t.definition}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted">No special terms in this story.</p>
      );
    case 'whatsapp':
      return <p className="text-sm leading-relaxed">{summary.content.lines.join(' ')}</p>;
  }
}

function SummarySkeleton() {
  return (
    <div aria-hidden className="space-y-2">
      <div className="h-3.5 w-11/12 animate-pulse rounded bg-surface-2" />
      <div className="h-3.5 w-4/5 animate-pulse rounded bg-surface-2" />
      <div className="h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
      <span className="sr-only">Summarizing…</span>
    </div>
  );
}
