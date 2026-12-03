'use client';

import {
  ADMIN_ACTION_INFO,
  ADMIN_ACTION_ORDER,
  type AdminAction,
  type TriggerResult,
} from '@techpulse/core/shared';
import { Play, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postJson } from '@/lib/client-api';

/** Run ingest now · Rebuild Top 5 · Rebuild digest · Regenerate quiz (SPEC §11.7). */
export function RunButtons() {
  const router = useRouter();
  const [busy, setBusy] = useState<AdminAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: AdminAction) {
    if (
      action === 'quiz' &&
      !window.confirm(
        "Regenerate this week's quiz? Everyone's answers and the leaderboard start over.",
      )
    ) {
      return;
    }
    setBusy(action);
    setMessage(null);
    try {
      const res = await postJson<TriggerResult>('/api/admin/run', { action });
      setMessage(
        `${ADMIN_ACTION_INFO[action].label}: started (${res.jobs.join(' → ')}${
          res.mode === 'remote' ? ', on AWS' : ''
        }). Refresh the log to follow it.`,
      );
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not start it.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {ADMIN_ACTION_ORDER.map((action) => (
          <button
            key={action}
            type="button"
            data-run={action}
            title={ADMIN_ACTION_INFO[action].hint}
            disabled={busy !== null}
            onClick={() => void run(action)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2 disabled:opacity-60"
          >
            <Play aria-hidden className="size-3.5 text-accent-text" />
            {busy === action ? 'Starting…' : ADMIN_ACTION_INFO[action].label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => router.refresh()}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg"
        >
          <RefreshCw aria-hidden className="size-3.5" /> Refresh
        </button>
      </div>
      {message && (
        <p role="status" className="mt-2 text-xs text-muted">
          {message}
        </p>
      )}
    </div>
  );
}
