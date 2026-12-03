'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { postJson } from '@/lib/client-api';

/** Purge a nickname's reactions and/or shares (SPEC §11.7). */
export function PurgeForm() {
  const router = useRouter();
  const [nickname, setNickname] = useState('');
  const [reactions, setReactions] = useState(true);
  const [shares, setShares] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const what = [reactions && 'reactions', shares && 'shares'].filter(Boolean).join(' and ');
    if (!window.confirm(`Delete every ${what} by “${nickname.trim()}”? This can’t be undone.`))
      return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await postJson<{ reactions: number; shares: number }>('/api/admin/purge', {
        nickname,
        reactions,
        shares,
      });
      setMessage(`Removed ${res.reactions} reactions and ${res.shares} shares.`);
      setNickname('');
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Nothing removed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 flex flex-wrap items-end gap-3">
      <label className="block">
        <span className="text-xs text-muted">Nickname</span>
        <input
          type="text"
          required
          maxLength={40}
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          className="mt-1 block w-48 rounded-md border border-border bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none"
        />
      </label>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={reactions}
          onChange={(e) => setReactions(e.target.checked)}
          className="size-4 accent-[var(--accent)]"
        />
        Reactions
      </label>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={shares}
          onChange={(e) => setShares(e.target.checked)}
          className="size-4 accent-[var(--accent)]"
        />
        Shares
      </label>
      <button
        type="submit"
        disabled={busy || !nickname.trim() || (!reactions && !shares)}
        className="inline-flex min-h-10 items-center rounded-md border border-bad/60 px-4 text-sm text-bad hover:bg-bad/10 disabled:opacity-50"
      >
        {busy ? 'Removing…' : 'Purge'}
      </button>
      {message && (
        <p role="status" className="w-full text-xs text-muted">
          {message}
        </p>
      )}
    </form>
  );
}
