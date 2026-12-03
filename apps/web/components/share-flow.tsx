'use client';

import {
  NICKNAME_MAX,
  shareLink,
  storyShareText,
  waMeUrl,
  type LastShared,
  type StoryCardData,
} from '@techpulse/core/shared';
import { Check, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { postJson } from '@/lib/client-api';
import { getNickname, nicknameSkipped, saveNickname, skipNickname } from '@/lib/device';
import { cn } from '@/lib/utils';
import { useSiteConfig } from './site-config';

/**
 * The share flow (SPEC §10.1). The message is built from the card's own data inside the
 * tap, so WhatsApp opens at once: the phone's share sheet where there is one (pick the
 * group), wa.me elsewhere; Copy is always offered. Afterwards "Posted it to the group?"
 * [Yes] records the share with the nickname, asked for once on this device.
 */

export type ShareChannel = 'whatsapp' | 'copy';
export type ShareTarget = Pick<StoryCardData, 'id' | 'title' | 'url' | 'sourceCount' | 'share'> & {
  /** A ready message (the daily digest); stories build theirs from the card. */
  text?: string;
  /** Where "Yes" is recorded (answers `{ lastShared }`); default: the story's share route. */
  recordUrl?: string;
};

interface ShareFlowApi {
  share(story: ShareTarget, channel: ShareChannel): void;
  /** Shares recorded from this page view (shown before the server data catches up). */
  localShares: ReadonlyMap<string, LastShared>;
  /**
   * The nickname, asking for it once on this device (SPEC §11.2: "on first interaction").
   * Resolves null when the user skips (or skipped before).
   */
  askNickname(): Promise<string | null>;
}

const ShareFlowContext = createContext<ShareFlowApi | null>(null);

export function useShareFlow(): ShareFlowApi {
  const api = useContext(ShareFlowContext);
  if (!api) throw new Error('useShareFlow needs <ShareFlowProvider>');
  return api;
}

/** The latest share of a story: this page's own, else what the server knew. */
export function useLastShared(id: string, server: LastShared | null): LastShared | null {
  return useShareFlow().localShares.get(id) ?? server;
}

export function useShareText(): (story: ShareTarget) => string {
  const { shareLinkTarget, siteUrl } = useSiteConfig();
  return useCallback(
    (story: ShareTarget) =>
      story.text ??
      storyShareText({
        headline: story.title,
        hook: story.share.hook,
        bullets: story.share.bullets,
        link: shareLink(story, shareLinkTarget, siteUrl || window.location.origin),
        sourceCount: story.sourceCount,
      }),
    [shareLinkTarget, siteUrl],
  );
}

/** Opens WhatsApp with the message; resolves false when the user cancelled the share sheet. */
export function openWhatsApp(text: string): Promise<boolean> {
  const url = waMeUrl(text);
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && typeof navigator.share === 'function') {
    return navigator.share({ text }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return false;
        window.location.href = url; // no share target, or the sheet failed
        return true;
      },
    );
  }
  const win = window.open(url, '_blank');
  if (win) win.opener = null;
  else window.location.href = url; // popup blocked
  return Promise.resolve(true);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API (plain http on the LAN) or permission denied.
    window.prompt('Copy this message:', text);
    return false;
  }
}

type Ask =
  | { step: 'ask'; story: ShareTarget; channel: ShareChannel; copied: boolean }
  | { step: 'saving'; story: ShareTarget; channel: ShareChannel }
  | { step: 'error'; story: ShareTarget; channel: ShareChannel; message: string }
  | { step: 'done'; story: ShareTarget; nickname: string | null };

export function ShareFlowProvider({ children }: { children: ReactNode }) {
  const buildText = useShareText();
  const [ask, setAsk] = useState<Ask | null>(null);
  /** The nickname sheet; `then` says what happens once a name is chosen (or skipped). */
  const [naming, setNaming] = useState<
    | { then: 'record' | 'rename'; story: ShareTarget; channel: ShareChannel }
    | { then: 'ask'; resolve: (name: string | null) => void }
    | null
  >(null);
  const [localShares, setLocalShares] = useState<ReadonlyMap<string, LastShared>>(new Map());
  // Only shown inside the prompt, which never renders on the server: no hydration mismatch.
  const [nickname, setNickname] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : getNickname(),
  );

  const share = useCallback(
    (story: ShareTarget, channel: ShareChannel) => {
      const text = buildText(story);
      if (channel === 'whatsapp') {
        void openWhatsApp(text).then((opened) => {
          if (opened) setAsk({ step: 'ask', story, channel, copied: false });
        });
      } else {
        void copyText(text).then((copied) => setAsk({ step: 'ask', story, channel, copied }));
      }
    },
    [buildText],
  );

  const record = useCallback(
    async (story: ShareTarget, channel: ShareChannel, name: string | null) => {
      setAsk({ step: 'saving', story, channel });
      try {
        const { lastShared } = await postJson<{ lastShared: LastShared }>(
          story.recordUrl ?? `/api/story/${story.id}/shared`,
          { channel, nickname: name },
        );
        setLocalShares((prev) => new Map(prev).set(story.id, lastShared));
        setAsk({ step: 'done', story, nickname: lastShared.nickname });
      } catch (err) {
        setAsk({
          step: 'error',
          story,
          channel,
          message: err instanceof Error ? err.message : 'Could not save that. Try again.',
        });
      }
    },
    [],
  );

  const answerYes = useCallback(
    (story: ShareTarget, channel: ShareChannel) => {
      const name = getNickname();
      if (name || nicknameSkipped()) void record(story, channel, name);
      else setNaming({ story, channel, then: 'record' });
    },
    [record],
  );

  // "Marked as shared" fades after a moment.
  useEffect(() => {
    if (ask?.step !== 'done') return;
    const timer = setTimeout(() => setAsk(null), 2500);
    return () => clearTimeout(timer);
  }, [ask]);

  const askNickname = useCallback((): Promise<string | null> => {
    const name = getNickname();
    if (name || nicknameSkipped()) return Promise.resolve(name);
    return new Promise((resolve) => setNaming({ then: 'ask', resolve }));
  }, []);

  const api = useMemo(
    () => ({ share, localShares, askNickname }),
    [share, localShares, askNickname],
  );

  return (
    <ShareFlowContext.Provider value={api}>
      {children}
      {ask && (
        <SharePrompt
          ask={ask}
          nickname={nickname}
          onYes={answerYes}
          onRetry={(story, channel) => void record(story, channel, getNickname())}
          onRename={(story, channel) => setNaming({ story, channel, then: 'rename' })}
          onClose={() => setAsk(null)}
        />
      )}
      <NicknameDialog
        open={naming !== null}
        initial={nickname ?? ''}
        onSave={(raw) => {
          const name = saveNickname(raw);
          setNickname(name);
          if (naming?.then === 'record') void record(naming.story, naming.channel, name);
          if (naming?.then === 'ask') naming.resolve(name);
          setNaming(null);
        }}
        onSkip={() => {
          if (naming?.then === 'record') {
            skipNickname();
            void record(naming.story, naming.channel, null);
          }
          if (naming?.then === 'ask') {
            skipNickname();
            naming.resolve(null);
          }
          setNaming(null);
        }}
      />
    </ShareFlowContext.Provider>
  );
}

function SharePrompt({
  ask,
  nickname,
  onYes,
  onRetry,
  onRename,
  onClose,
}: {
  ask: Ask;
  nickname: string | null;
  onYes: (story: ShareTarget, channel: ShareChannel) => void;
  onRetry: (story: ShareTarget, channel: ShareChannel) => void;
  onRename: (story: ShareTarget, channel: ShareChannel) => void;
  onClose: () => void;
}) {
  const button =
    'inline-flex min-h-10 items-center justify-center rounded-md px-4 text-sm font-medium disabled:opacity-60';
  return (
    <div
      role="dialog"
      aria-labelledby="share-prompt-title"
      data-share-prompt
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-xl border border-border-strong bg-surface p-3 shadow-2xl shadow-black/40"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="absolute top-1.5 right-1.5 inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
      >
        <X aria-hidden className="size-4" />
      </button>
      {ask.step === 'done' ? (
        <p id="share-prompt-title" role="status" className="flex items-center gap-2 pr-8 text-sm">
          <Check aria-hidden className="size-4 text-ok" />
          Marked as shared{ask.nickname ? ` by ${ask.nickname}` : ''}. Thanks!
        </p>
      ) : (
        <>
          {ask.step === 'ask' && ask.channel === 'copy' && (
            <p role="status" className="pr-8 text-xs text-muted">
              {ask.copied
                ? 'Message copied. Paste it in the group.'
                : 'Copy the message, then paste it in the group.'}
            </p>
          )}
          <p id="share-prompt-title" className="pr-8 text-sm font-medium">
            Posted it to the group?
          </p>
          <p className="mt-0.5 line-clamp-1 pr-8 text-xs text-muted">{ask.story.title}</p>
          {ask.step === 'error' && (
            <p role="alert" className="mt-1.5 text-xs text-bad">
              {ask.message}
            </p>
          )}
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              data-share-answer="yes"
              disabled={ask.step === 'saving'}
              onClick={() =>
                ask.step === 'error'
                  ? onRetry(ask.story, ask.channel)
                  : onYes(ask.story, ask.channel)
              }
              className={cn(button, 'bg-accent text-accent-fg hover:opacity-90')}
            >
              {ask.step === 'saving' ? 'Saving…' : ask.step === 'error' ? 'Try again' : 'Yes'}
            </button>
            <button
              type="button"
              data-share-answer="no"
              onClick={onClose}
              className={cn(button, 'border border-border hover:bg-surface-2')}
            >
              Not yet
            </button>
            {nickname && ask.step === 'ask' && (
              <p className="ml-auto truncate text-xs text-muted">
                as {nickname} ·{' '}
                <button
                  type="button"
                  onClick={() => onRename(ask.story, ask.channel)}
                  className="underline hover:text-fg"
                >
                  change
                </button>
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** The nickname sheet: a native <dialog> (bottom sheet on phones, centered on desktop). */
function NicknameDialog({
  open,
  initial,
  onSave,
  onSkip,
}: {
  open: boolean;
  initial: string;
  onSave: (name: string) => void;
  onSkip: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="nickname-title"
      onCancel={(e) => {
        e.preventDefault(); // Escape = Skip
        onSkip();
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-2xl border border-border-strong bg-surface p-0 text-fg backdrop:bg-black/60 sm:m-auto sm:max-w-sm sm:rounded-2xl"
    >
      {open && (
        <form
          className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(String(new FormData(e.currentTarget).get('nickname') ?? ''));
          }}
        >
          <h2 id="nickname-title" className="text-base font-semibold">
            What should the group call you?
          </h2>
          <p className="mt-1 text-sm text-muted">
            Stories you post show “Shared by” with this name. No account needed.
          </p>
          <label htmlFor="nickname-input" className="mt-3 block text-xs font-medium text-muted">
            Nickname
          </label>
          <input
            id="nickname-input"
            name="nickname"
            defaultValue={initial}
            required
            maxLength={NICKNAME_MAX}
            autoComplete="nickname"
            enterKeyHint="done"
            // The sheet opens from a tap on "Yes": typing is the next step.
            autoFocus
            className="mt-1 h-11 w-full rounded-md border border-border bg-bg px-3 text-base outline-none focus:border-accent"
          />
          <div className="mt-4 flex gap-2">
            <button
              type="submit"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
            >
              Save
            </button>
            <button
              type="button"
              onClick={onSkip}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border px-4 text-sm hover:bg-surface-2"
            >
              Skip
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
