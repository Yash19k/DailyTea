'use client';

import { MessageSquare, RotateCcw, Send } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { identityHeaders } from '@/lib/device';
import { cn } from '@/lib/utils';

/**
 * "Ask about this story" (SPEC §11.4). The conversation lives here (never on the server);
 * answers stream in as NDJSON events and still work when a proxy buffers the response.
 */

const MAX_TURNS = 6;
const MAX_QUESTION = 500;
const SUGGESTIONS = [
  'What happened, in short?',
  'Why does it matter for developers?',
  'What do the outlets disagree on?',
];

interface Message {
  role: 'user' | 'assistant';
  text: string;
  /** The answer came from the summary because the model was unavailable. */
  fallback?: boolean;
  error?: string;
}

type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; fallback: boolean }
  | { type: 'error'; message: string };

function parseLines(buffer: string, onEvent: (e: ChatEvent) => void): string {
  const lines = buffer.split('\n');
  const rest = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      onEvent(JSON.parse(line) as ChatEvent);
    } catch {
      // A broken line: skip it rather than lose the answer.
    }
  }
  return rest;
}

export function StoryChat({ storyId, className }: { storyId: string; className?: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const questions = messages.filter((m) => m.role === 'user').length;
  const full = questions >= MAX_TURNS;

  function patchLast(update: (m: Message) => Message) {
    setMessages((prev) => {
      const last = prev.at(-1);
      return last ? [...prev.slice(0, -1), update(last)] : prev;
    });
  }

  async function ask(question: string) {
    const text = question.trim().slice(0, MAX_QUESTION);
    if (!text || busy || full) return;
    // Earlier answers that failed outright aren't sent back as context.
    const history = messages
      .filter((m) => m.text && !m.error)
      .map(({ role, text: t }) => ({ role, text: t }));
    setMessages((prev) => [...prev, { role: 'user', text }, { role: 'assistant', text: '' }]);
    setDraft('');
    setNotice(null);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const onEvent = (e: ChatEvent) => {
      if (e.type === 'delta') patchLast((m) => ({ ...m, text: m.text + e.text }));
      else if (e.type === 'done') patchLast((m) => ({ ...m, fallback: e.fallback }));
      else patchLast((m) => ({ ...m, error: e.message }));
    };

    try {
      const res = await fetch(`/api/story/${storyId}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...identityHeaders() },
        body: JSON.stringify({ messages: [...history, { role: 'user', text }] }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }
      if (!res.body) {
        parseLines(`${await res.text()}\n`, onEvent);
      } else {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer = parseLines(buffer + value, onEvent);
        }
        parseLines(`${buffer}\n`, onEvent);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : 'Could not get an answer.';
      // The question wasn't answered: drop it so it doesn't count as a turn.
      setMessages((prev) => prev.slice(0, -2));
      setDraft(text);
      setNotice(message);
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(draft);
  }

  function reset() {
    abortRef.current?.abort();
    setMessages([]);
    setNotice(null);
    setBusy(false);
  }

  return (
    <div className={cn('rounded-lg border border-border bg-surface', className)}>
      {messages.length === 0 ? (
        <div className="p-3">
          <p className="text-sm text-muted">
            Ask anything about this story. Answers come only from the articles above.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                data-chat-suggestion
                onClick={() => void ask(s)}
                className="inline-flex min-h-8 items-center rounded-full px-3 text-xs ring-1 ring-border hover:bg-surface-2"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ol aria-live="polite" className="space-y-3 p-3">
          {messages.map((m, i) => (
            <li
              key={i}
              data-chat-message={m.role}
              className={cn(
                'text-sm whitespace-pre-wrap',
                m.role === 'user' ? 'ml-8 rounded-lg bg-surface-2 px-3 py-2' : 'mr-4',
              )}
            >
              {m.role === 'assistant' && !m.text && !m.error ? (
                <span className="text-muted">Reading the articles…</span>
              ) : (
                m.text
              )}
              {m.fallback && (
                <span className="mt-1 block text-[11px] text-muted">
                  From the summary, not the AI.
                </span>
              )}
              {m.error && (
                <span role="alert" className="mt-1 block text-xs text-bad">
                  {m.error}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-border p-2">
        <MessageSquare aria-hidden className="ml-1 size-4 shrink-0 text-muted" />
        <label htmlFor={`chat-${storyId}`} className="sr-only">
          Your question
        </label>
        <input
          id={`chat-${storyId}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_QUESTION}
          disabled={busy || full}
          placeholder={full ? 'That’s 6 questions: start a new chat' : 'Ask about this story…'}
          enterKeyHint="send"
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
        />
        {messages.length > 0 && (
          <button
            type="button"
            onClick={reset}
            aria-label="New chat"
            title="New chat"
            className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
          >
            <RotateCcw aria-hidden className="size-4" />
          </button>
        )}
        <button
          type="submit"
          disabled={busy || full || !draft.trim()}
          aria-label="Ask"
          className="inline-flex size-9 items-center justify-center rounded-md bg-accent text-accent-fg disabled:opacity-50"
        >
          <Send aria-hidden className="size-4" />
        </button>
      </form>
      <p className="flex justify-between gap-2 px-3 pb-2 text-[11px] text-muted">
        <span>AI answers · can contain mistakes · not stored</span>
        <span className="font-mono">
          {questions}/{MAX_TURNS}
        </span>
      </p>
      {notice && (
        <p role="alert" className="px-3 pb-3 text-xs text-bad">
          {notice}
        </p>
      )}
    </div>
  );
}
