'use client';

import { useEffect } from 'react';

const CARD = '[data-story-card]';
const CARD_LINK = '[data-card-link]';

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** Card buttons the letter keys press on the focused story. */
const ACTIONS: Record<string, string> = { s: 'summarize', w: 'whatsapp' };

/**
 * Desktop shortcuts (SPEC §8.1): `j` / `k` move between stories (Enter opens one), `/`
 * focuses search, `s` summarizes and `w` shares the focused story to WhatsApp.
 */
export function KeyboardShortcuts() {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      if (e.key === '/') {
        const search = document.getElementById('site-search');
        if (search) {
          e.preventDefault();
          search.focus();
        }
        return;
      }
      const action = ACTIONS[e.key];
      if (action) {
        const card = document.activeElement?.closest(CARD);
        const button = card?.querySelector<HTMLElement>(`[data-action="${action}"]`);
        if (button) {
          e.preventDefault();
          button.click(); // a key press is a user gesture: WhatsApp may open from here
        }
        return;
      }
      if (e.key !== 'j' && e.key !== 'k') return;
      const links = [...document.querySelectorAll<HTMLElement>(CARD_LINK)];
      if (links.length === 0) return;
      const active = document.activeElement;
      const current = links.findIndex(
        (link) => link === active || (active && link.closest(CARD)?.contains(active)),
      );
      const step = e.key === 'j' ? 1 : -1;
      const next =
        current === -1
          ? step > 0
            ? 0
            : links.length - 1
          : Math.min(links.length - 1, Math.max(0, current + step));
      const target = links[next];
      if (!target) return;
      e.preventDefault();
      target.focus({ preventScroll: true });
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      (target.closest(CARD) ?? target).scrollIntoView({
        block: 'nearest',
        behavior: reduce ? 'auto' : 'smooth',
      });
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return null;
}
