'use client';

import { CATEGORIES, CATEGORY_SHORT, type Category, type PushPrefs } from '@techpulse/core/shared';
import { Bell, BellRing, Download, Share, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  currentSubscription,
  disablePush,
  enablePush,
  isIos,
  isStandalone,
  pushSupported,
  registerServiceWorker,
  storedPrefs,
  updatePushPrefs,
} from '@/lib/push-client';
import { cn } from '@/lib/utils';
import { useSiteConfig } from './site-config';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

type Support = 'checking' | 'ok' | 'ios-install' | 'unsupported' | 'not-configured';

/**
 * Notifications and install (SPEC §11.6): a bell in the header opens a sheet with this
 * device's push choices (daily digest on by default, breaking news off, categories) and
 * the install hint: on iOS, web push only works from the home screen.
 */
export function NotificationsButton() {
  const { vapidPublicKey } = useSiteConfig();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [support, setSupport] = useState<Support>('checking');
  const [enabled, setEnabled] = useState(false);
  const [prefs, setPrefs] = useState<PushPrefs>({ digest: true, breaking: false, categories: [] });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);

  // Register the service worker (offline feed) and catch the install prompt.
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    registerServiceWorker().catch(() => undefined);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  async function openSheet() {
    setMessage(null);
    setOpen(true);
    setPrefs(storedPrefs());
    if (!vapidPublicKey) return setSupport('not-configured');
    if (isIos() && !isStandalone()) return setSupport('ios-install');
    if (!pushSupported()) return setSupport('unsupported');
    setSupport('ok');
    setEnabled(Boolean(await currentSubscription().catch(() => null)));
  }

  async function run(action: () => Promise<void>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage(done);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const change = (next: PushPrefs) => {
    setPrefs(next);
    if (enabled) void run(() => updatePushPrefs(next), 'Saved.');
  };

  const toggleCategory = (c: Category) =>
    change({
      ...prefs,
      categories: prefs.categories.includes(c)
        ? prefs.categories.filter((x) => x !== c)
        : [...prefs.categories, c],
    });

  return (
    <>
      <button
        type="button"
        onClick={() => void openSheet()}
        aria-label="Notifications and install"
        title="Notifications"
        className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
      >
        <Bell aria-hidden className="size-4" />
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="notify-title"
        onClose={() => setOpen(false)}
        className="m-0 mt-auto w-full max-w-none rounded-t-2xl border border-border-strong bg-surface p-0 text-fg backdrop:bg-black/60 sm:m-auto sm:max-w-md sm:rounded-2xl"
      >
        {open && (
          <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-start justify-between gap-3">
              <h2 id="notify-title" className="flex items-center gap-2 text-base font-semibold">
                <BellRing aria-hidden className="size-4 text-accent-text" /> Notifications
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="-mt-1 -mr-1 inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>

            {support === 'ios-install' && (
              <p data-install-hint className="mt-3 rounded-lg bg-accent-soft p-3 text-sm">
                On iPhone and iPad, notifications work once TechPulse is on your home screen: tap{' '}
                <Share aria-label="Share" className="inline size-4 align-text-bottom" /> Share →{' '}
                <strong>Add to Home Screen</strong>, then open it from there.
              </p>
            )}
            {support === 'unsupported' && (
              <p className="mt-3 text-sm text-muted">This browser can’t show web notifications.</p>
            )}
            {support === 'not-configured' && (
              <p className="mt-3 text-sm text-muted">
                Notifications aren’t set up on this server yet.
              </p>
            )}

            {support === 'ok' && (
              <>
                <p className="mt-1 text-sm text-muted">
                  {enabled
                    ? 'On for this device.'
                    : 'Get the daily Top 5 reminder (and breaking news, if you like).'}
                </p>
                <fieldset className="mt-3 space-y-2" disabled={busy}>
                  <legend className="sr-only">What to get</legend>
                  <Toggle
                    label="Daily digest reminder"
                    hint="Every morning when the Top 5 is ready to send"
                    checked={prefs.digest}
                    onChange={(v) => change({ ...prefs, digest: v })}
                  />
                  <Toggle
                    label="Breaking news"
                    hint="At most 2 a day, never 23:00–07:30"
                    checked={prefs.breaking}
                    onChange={(v) => change({ ...prefs, breaking: v })}
                  />
                </fieldset>
                {prefs.breaking && (
                  <div className="mt-3">
                    <p className="text-xs text-muted">
                      Breaking news about (none picked = everything):
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {CATEGORIES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-pressed={prefs.categories.includes(c)}
                          onClick={() => toggleCategory(c)}
                          className={cn(
                            'inline-flex min-h-8 items-center rounded-full px-3 text-xs ring-1 ring-border',
                            prefs.categories.includes(c) && 'bg-accent-soft ring-accent',
                          )}
                        >
                          {CATEGORY_SHORT[c]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="mt-4 flex gap-2">
                  {enabled ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await disablePush();
                          setEnabled(false);
                        }, 'Notifications are off for this device.')
                      }
                      className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-border px-4 text-sm hover:bg-surface-2"
                    >
                      Turn off
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-action="enable-push"
                      disabled={busy || !vapidPublicKey}
                      onClick={() =>
                        void run(async () => {
                          await enablePush(vapidPublicKey!, prefs);
                          setEnabled(true);
                        }, 'Notifications are on.')
                      }
                      className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
                    >
                      {busy ? 'Working…' : 'Turn on notifications'}
                    </button>
                  )}
                </div>
              </>
            )}

            {installEvent && (
              <button
                type="button"
                onClick={() => void installEvent.prompt().then(() => setInstallEvent(null))}
                className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-md border border-border text-sm hover:bg-surface-2"
              >
                <Download aria-hidden className="size-4" /> Install TechPulse as an app
              </button>
            )}

            {message && (
              <p role="status" className="mt-3 text-xs text-muted">
                {message}
              </p>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-surface-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-[var(--accent)]"
      />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </label>
  );
}
