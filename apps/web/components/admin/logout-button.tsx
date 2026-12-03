'use client';

import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postJson } from '@/lib/client-api';

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void postJson('/api/admin/logout', {})
          .catch(() => undefined)
          .finally(() => {
            router.replace('/admin/login');
            router.refresh();
          });
      }}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg"
    >
      <LogOut aria-hidden className="size-3.5" /> Log out
    </button>
  );
}
