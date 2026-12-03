'use client';

import { KeyRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { postJson } from '@/lib/client-api';

/** The admin token form (SPEC §11.7): the server sets an httpOnly session cookie. */
export function AdminLoginForm() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postJson('/api/admin/login', { token });
      setToken('');
      router.replace('/admin');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-5 space-y-3">
      <label className="block">
        <span className="text-sm font-medium">Admin token</span>
        <input
          type="password"
          name="token"
          autoComplete="current-password"
          required
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy || !token}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90 disabled:opacity-60"
      >
        <KeyRound aria-hidden className="size-4" />
        {busy ? 'Checking…' : 'Log in'}
      </button>
    </form>
  );
}
