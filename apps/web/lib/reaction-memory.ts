import { isReactionEmoji, type ReactionEmoji } from '@techpulse/core/shared';

/**
 * This device's own reactions, remembered in localStorage so feed cards (shared, cached
 * data) can show which ones are "mine". The server stays the truth: every toggle answers
 * with it. Browser only.
 */

const KEY = 'techpulse.reactions';
const MAX_STORIES = 300;

function read(): Record<string, ReactionEmoji[]> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ReactionEmoji[]>) : {};
  } catch {
    return {};
  }
}

export function rememberedReactions(storyId: string): ReactionEmoji[] {
  const mine = read()[storyId];
  return Array.isArray(mine) ? mine.filter(isReactionEmoji) : [];
}

const listeners = new Set<() => void>();

/** useSyncExternalStore: changes from this tab (rememberReactions) and from other tabs. */
export function subscribeRemembered(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** A stable snapshot of one story's remembered reactions ("🔥,👀"). */
export const rememberedSnapshot = (storyId: string): string =>
  rememberedReactions(storyId).join(',');

export const parseSnapshot = (snapshot: string): ReactionEmoji[] =>
  snapshot.split(',').filter(isReactionEmoji);

export function rememberReactions(storyId: string, mine: readonly ReactionEmoji[]): void {
  const all = read();
  delete all[storyId];
  if (mine.length > 0) all[storyId] = [...mine];
  // Keys keep insertion order: the oldest stories go first.
  const keys = Object.keys(all);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_STORIES))) delete all[key];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: only the highlight is lost.
  }
  for (const listener of listeners) listener();
}
