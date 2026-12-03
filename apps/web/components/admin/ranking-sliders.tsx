'use client';

import {
  CATEGORY_SHORT,
  RANKING_WEIGHT_FIELDS,
  type RankingPreview,
  type RankingWeights,
} from '@techpulse/core/shared';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { postJson, sendJson } from '@/lib/client-api';
import { storyPath } from '@/lib/links';
import { cn } from '@/lib/utils';

const same = (a: RankingWeights, b: RankingWeights) =>
  RANKING_WEIGHT_FIELDS.every((f) => a[f.key] === b[f.key]);

/**
 * Ranking weight sliders with a live preview of the top 10 under the new weights
 * (SPEC §11.7). Nothing changes for the group until Save; saving also re-ranks.
 */
export function RankingSliders({
  initial,
  defaults,
}: {
  initial: RankingPreview;
  defaults: RankingWeights;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial.saved);
  const [weights, setWeights] = useState(initial.weights);
  const [preview, setPreview] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);

  // Debounced preview: the server re-scores the 72 h window for each change.
  useEffect(() => {
    if (same(weights, preview.weights)) return;
    const timer = setTimeout(() => {
      request.current?.abort();
      const ctrl = new AbortController();
      request.current = ctrl;
      setLoading(true);
      postJson<RankingPreview>('/api/admin/ranking/preview', { weights }, ctrl.signal)
        .then((p) => {
          setPreview(p);
          setMessage(null);
        })
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted)
            setMessage(err instanceof Error ? err.message : 'Preview failed');
        })
        .finally(() => {
          if (request.current === ctrl) setLoading(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [weights, preview.weights]);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await sendJson<{ weights: RankingWeights; rerank: unknown }>(
        'PUT',
        '/api/admin/ranking',
        { weights },
      );
      setSaved(res.weights);
      setMessage(
        res.rerank
          ? 'Saved. Re-ranking now: the feed follows in a minute.'
          : 'Saved. The next rank run (every 15 min) applies it.',
      );
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Not saved');
    } finally {
      setSaving(false);
    }
  }

  const dirty = !same(weights, saved);

  return (
    <div className="mt-3 grid gap-5 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <div className="space-y-3">
        {RANKING_WEIGHT_FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{f.label}</span>
              <span data-weight={f.key} className="font-mono text-xs">
                {weights[f.key].toFixed(2)}
                {weights[f.key] !== saved[f.key] && (
                  <span className="text-muted"> (saved {saved[f.key].toFixed(2)})</span>
                )}
              </span>
            </span>
            <input
              type="range"
              name={f.key}
              min={f.min}
              max={f.max}
              step={f.step}
              value={weights[f.key]}
              onChange={(e) => setWeights({ ...weights, [f.key]: Number(e.target.value) })}
              className="mt-1 w-full accent-[var(--accent)]"
            />
            <span className="block text-xs text-muted">{f.hint}</span>
          </label>
        ))}
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || saving}
            className="inline-flex min-h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save weights'}
          </button>
          <button
            type="button"
            onClick={() => setWeights(saved)}
            disabled={!dirty || saving}
            className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm hover:bg-surface-2 disabled:opacity-50"
          >
            Undo changes
          </button>
          <button
            type="button"
            onClick={() => setWeights({ ...defaults })}
            disabled={same(weights, defaults) || saving}
            className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm hover:bg-surface-2 disabled:opacity-50"
          >
            Defaults
          </button>
        </div>
        {message && (
          <p role="status" className="text-xs text-muted">
            {message}
          </p>
        )}
      </div>

      <div aria-busy={loading}>
        <p className="text-xs text-muted">
          Top 10 of {preview.considered} stories under {dirty ? 'these' : 'the saved'} weights
          {loading ? ' · updating…' : ''}. Arrows compare with the saved weights.
        </p>
        <ol
          data-ranking-preview
          className={cn(
            'mt-2 divide-y divide-border rounded-lg border border-border bg-surface',
            loading && 'opacity-60',
          )}
        >
          {preview.top.map((item, i) => {
            const place = i + 1;
            const moved = item.savedRank === null ? null : item.savedRank - place;
            return (
              <li key={item.id} className="flex items-start gap-3 px-3 py-2">
                <span className="w-5 shrink-0 pt-0.5 text-right font-mono text-xs text-muted">
                  {place}
                </span>
                <div className="min-w-0 flex-1">
                  <a
                    href={storyPath(item.id)}
                    className="line-clamp-2 text-sm font-medium hover:underline"
                  >
                    {item.title}
                  </a>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    {item.hotScore.toFixed(3)} · {item.sourceCount}{' '}
                    {item.sourceCount === 1 ? 'outlet' : 'outlets'} ·{' '}
                    {CATEGORY_SHORT[item.category]}
                    {item.whyHot.length ? ` · ${item.whyHot.join(' · ')}` : ''}
                  </p>
                </div>
                <span className="shrink-0 pt-0.5 font-mono text-[11px]">
                  {moved === null ? (
                    <span className="text-accent-text">new</span>
                  ) : moved > 0 ? (
                    <span className="inline-flex items-center text-ok">
                      <ArrowUp aria-label="up" className="size-3" />
                      {moved}
                    </span>
                  ) : moved < 0 ? (
                    <span className="inline-flex items-center text-bad">
                      <ArrowDown aria-label="down" className="size-3" />
                      {-moved}
                    </span>
                  ) : (
                    <span className="text-muted">=</span>
                  )}
                </span>
              </li>
            );
          })}
          {preview.top.length === 0 && (
            <li className="px-3 py-4 text-sm text-muted">
              No stories from the last 72 hours to rank yet: the preview fills in once the jobs have
              run.
            </li>
          )}
        </ol>
      </div>
    </div>
  );
}
