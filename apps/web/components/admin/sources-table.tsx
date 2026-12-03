'use client';

import {
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
  type AdminSource,
  type AdminSourceState,
} from '@techpulse/core/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TimeAgo } from '@/components/time-ago';
import { sendJson } from '@/lib/client-api';
import { cn } from '@/lib/utils';

const STATE_DOT: Record<AdminSourceState, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  down: 'bg-bad',
  off: 'bg-border-strong',
};
const STATE_LABEL: Record<AdminSourceState, string> = {
  ok: 'Healthy',
  warn: 'Needs a look',
  down: 'Failing',
  off: 'Off',
};

/** Sources health with on/off toggles and weights (SPEC §11.7). */
export function SourcesTable({ sources }: { sources: AdminSource[] }) {
  const counts = sources.reduce<Record<AdminSourceState, number>>(
    (acc, s) => ({ ...acc, [s.state]: acc[s.state] + 1 }),
    { ok: 0, warn: 0, down: 0, off: 0 },
  );
  return (
    <>
      <p className="mt-1 text-xs text-muted">
        {counts.ok} healthy · {counts.warn} need a look · {counts.down} failing · {counts.off} off.
        Five failures in a row turn a source off; turning it back on resets the count.
      </p>
      {/* `relative`: the overflow box must be positioned to clip sr-only children. */}
      <div className="relative mt-3 overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-surface-2 text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Source
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Last fetch
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Items
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                24 h
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Weight
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                On
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sources.map((s) => (
              <SourceRow key={s.id} source={s} />
            ))}
            {sources.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-muted">
                  No sources yet. Run <code className="font-mono text-xs">pnpm seed</code> (on AWS:{' '}
                  <code className="font-mono text-xs">pnpm prod seed</code>) to add the ones in
                  sources.config.ts.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SourceRow({ source: s }: { source: AdminSource }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(s.enabled);
  const [weight, setWeight] = useState(String(s.weight));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(patch: { enabled?: boolean; weight?: number }) {
    setBusy(true);
    setError(null);
    try {
      const res = await sendJson<{ enabled: boolean; weight: number }>(
        'PATCH',
        `/api/admin/sources/${s.id}`,
        patch,
      );
      setEnabled(res.enabled);
      setWeight(String(res.weight));
      router.refresh();
    } catch (err) {
      setEnabled(s.enabled);
      setWeight(String(s.weight));
      setError(err instanceof Error ? err.message : 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  const commitWeight = () => {
    const value = Number(weight);
    if (!Number.isFinite(value) || value === s.weight) return setWeight(String(s.weight));
    void save({ weight: value });
  };

  return (
    <tr data-source={s.slug} className={cn(!enabled && 'opacity-70')}>
      <td className="px-3 py-2 align-top">
        <div className="flex items-center gap-2">
          <span
            aria-hidden
            title={STATE_LABEL[s.state]}
            className={cn('size-2 shrink-0 rounded-full', STATE_DOT[s.state])}
          />
          <span className="sr-only">{STATE_LABEL[s.state]}:</span>
          {s.homepage ? (
            <a
              href={s.homepage}
              target="_blank"
              rel="noreferrer"
              className="font-medium hover:underline"
            >
              {s.name}
            </a>
          ) : (
            <span className="font-medium">{s.name}</span>
          )}
          <span className="font-mono text-[11px] text-muted">
            {s.type}
            {s.brittle ? ' · brittle' : ''}
          </span>
        </div>
        {(s.note || s.lastError) && (
          <p
            className={cn(
              'mt-0.5 line-clamp-2 pl-4 text-xs',
              s.state === 'down' ? 'text-bad' : 'text-muted',
            )}
            title={s.lastError ?? undefined}
          >
            {s.note}
            {s.lastError && s.note !== s.lastError ? ` · ${s.lastError}` : ''}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-0.5 pl-4 text-xs text-bad">
            {error}
          </p>
        )}
      </td>
      <td className="px-3 py-2 align-top text-xs whitespace-nowrap text-muted">
        {s.lastFetchedAt ? <TimeAgo iso={s.lastFetchedAt} /> : 'never'}
        {s.lastStatus && <span className="block font-mono text-[11px]">{s.lastStatus}</span>}
      </td>
      <td className="px-3 py-2 text-right align-top font-mono text-xs">{s.lastItemCount ?? '–'}</td>
      <td className="px-3 py-2 text-right align-top font-mono text-xs whitespace-nowrap">
        {s.articles24h} new
        <span className={cn('block text-[11px]', s.failures24h ? 'text-bad' : 'text-muted')}>
          {s.runs24h} runs{s.failures24h ? `, ${s.failures24h} failed` : ''}
        </span>
      </td>
      <td className="px-3 py-2 align-top">
        <input
          type="number"
          inputMode="decimal"
          aria-label={`Weight of ${s.name}`}
          min={SOURCE_WEIGHT_MIN}
          max={SOURCE_WEIGHT_MAX}
          step={0.05}
          value={weight}
          disabled={busy}
          onChange={(e) => setWeight(e.target.value)}
          onBlur={commitWeight}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="w-20 rounded-md border border-border bg-surface px-2 py-1 font-mono text-xs focus:border-accent focus:outline-none"
        />
      </td>
      <td className="px-3 py-2 align-top">
        <input
          type="checkbox"
          role="switch"
          aria-label={`${s.name} enabled`}
          checked={enabled}
          disabled={busy}
          onChange={(e) => {
            setEnabled(e.target.checked);
            void save({ enabled: e.target.checked });
          }}
          className="size-4 accent-[var(--accent)]"
        />
      </td>
    </tr>
  );
}
