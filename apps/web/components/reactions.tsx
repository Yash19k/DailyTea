'use client';

import {
  REACTION_EMOJIS,
  REACTION_META,
  type ReactionCounts,
  type ReactionEmoji,
} from '@techpulse/core/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { postJson } from '@/lib/client-api';
import {
  parseSnapshot,
  rememberedSnapshot,
  rememberReactions,
  subscribeRemembered,
} from '@/lib/reaction-memory';
import { cn } from '@/lib/utils';
import { useShareFlow } from './share-flow';

interface State {
  counts: ReactionCounts;
  mine: ReactionEmoji[];
}

function applied(state: State, emoji: ReactionEmoji, on: boolean): State {
  if (state.mine.includes(emoji) === on) return state;
  const n = Math.max(0, (state.counts[emoji] ?? 0) + (on ? 1 : -1));
  const counts = { ...state.counts };
  if (n > 0) counts[emoji] = n;
  else delete counts[emoji];
  const mine = on ? [...state.mine, emoji] : state.mine.filter((e) => e !== emoji);
  return { counts, mine };
}

/**
 * 🔥 🤯 👀 🧠 (SPEC §11.2). Taps update at once and the server's answer replaces the guess;
 * the first tap on a device asks for a nickname. `mine` comes from the server on the story
 * page and from this device's memory on (cached) feed cards.
 */
export function ReactionBar({
  storyId,
  counts,
  mine,
  compact = false,
  className,
}: {
  storyId: string;
  counts: ReactionCounts;
  mine?: ReactionEmoji[];
  compact?: boolean;
  className?: string;
}) {
  const { askNickname } = useShareFlow();
  // Counts from the server (props, then each toggle's answer); `mine` from the server when
  // known, else this device's memory (read after hydration: the server can't see it).
  const [current, setCurrent] = useState<{ counts: ReactionCounts; mine: ReactionEmoji[] | null }>({
    counts,
    mine: mine ?? null,
  });
  const remembered = useSyncExternalStore(
    subscribeRemembered,
    () => rememberedSnapshot(storyId),
    () => '',
  );
  const state: State = { counts: current.counts, mine: current.mine ?? parseSnapshot(remembered) };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mine) rememberReactions(storyId, mine);
  }, [storyId, mine]);

  async function toggle(emoji: ReactionEmoji) {
    if (busy) return;
    const on = !state.mine.includes(emoji);
    setBusy(true);
    setError(null);
    await askNickname();
    const before = current;
    setCurrent(applied(state, emoji, on));
    try {
      const next = await postJson<State>(`/api/story/${storyId}/react`, { emoji, on });
      setCurrent(next);
      rememberReactions(storyId, next.mine);
    } catch (err) {
      setCurrent(before);
      setError(err instanceof Error ? err.message : 'Could not save that reaction.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      <div role="group" aria-label="Reactions" className="flex items-center gap-1">
        {REACTION_EMOJIS.map((emoji) => {
          const n = state.counts[emoji] ?? 0;
          const pressed = state.mine.includes(emoji);
          const meta = REACTION_META[emoji];
          return (
            <button
              key={emoji}
              type="button"
              data-reaction={emoji}
              aria-pressed={pressed}
              aria-label={`${meta.label}${n > 0 ? `: ${n}` : ''}`}
              title={meta.label}
              onClick={() => void toggle(emoji)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full ring-1 ring-border transition-colors hover:bg-surface-2',
                compact ? 'min-h-8 px-2 text-xs' : 'min-h-10 px-3 text-sm',
                pressed && 'bg-accent-soft ring-accent',
                !compact || n > 0 || pressed ? '' : 'opacity-70',
              )}
            >
              <span aria-hidden>{meta.glyph}</span>
              {n > 0 && <span className="font-mono text-[11px]">{n}</span>}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="w-full text-[11px] text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
