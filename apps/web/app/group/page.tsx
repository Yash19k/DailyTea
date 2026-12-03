import { GROUP_PICKS_HOURS, groupPicks, shareHistory } from '@techpulse/core/group';
import { Bot, Copy, MessageCircle } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { StoryCard } from '@/components/story-card';
import { TimeAgo } from '@/components/time-ago';
import { storyPath } from '@/lib/links';

export const metadata: Metadata = {
  title: 'The group',
  description: 'What the group reacted to in the last two days, and everything it shared.',
};

const HISTORY_PAGE = 50;

/** Group picks (most reacted in 48 h) and the shared history (SPEC §8.2, §11.2). */
export default async function GroupPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const raw = (await searchParams).before;
  const before =
    typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : undefined;
  const [picks, history] = await Promise.all([
    before ? Promise.resolve([]) : groupPicks({ limit: 10 }),
    shareHistory({ limit: HISTORY_PAGE, ...(before ? { before } : {}) }),
  ]);
  const last = history.at(-1);

  return (
    <div className="mx-auto mt-6 max-w-3xl">
      <h1 className="text-2xl font-semibold">The group</h1>
      <p className="mt-1 text-sm text-muted">
        What friends reacted to and shared. No accounts: each device picks a nickname.
      </p>

      {!before && (
        <section aria-labelledby="picks-title" className="mt-7">
          <h2 id="picks-title" className="text-sm font-semibold tracking-wide uppercase">
            Group picks{' '}
            <span className="font-mono font-normal text-muted normal-case">
              · most reacted in {GROUP_PICKS_HOURS} h
            </span>
          </h2>
          {picks.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-border p-5 text-sm text-muted">
              No reactions in the last two days. React to a story with 🔥 🤯 👀 or 🧠 and it shows
              up here.
            </p>
          ) : (
            <ol className="mt-3 space-y-3">
              {picks.map((p) => (
                <li key={p.story.id}>
                  <p className="mb-1 font-mono text-[11px] text-muted">
                    {p.reactors} {p.reactors === 1 ? 'person' : 'people'} reacted
                  </p>
                  <StoryCard story={p.story} />
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      <section aria-labelledby="history-title" className="mt-9">
        <h2 id="history-title" className="text-sm font-semibold tracking-wide uppercase">
          Shared to the group
        </h2>
        {history.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border p-5 text-sm text-muted">
            {before
              ? 'Nothing older.'
              : 'Nothing shared yet. After sending a story, answer “Posted it to the group?” with Yes.'}
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
            {history.map((h) => (
              <li key={h.id} data-share-row className="flex items-start gap-3 p-3">
                <span aria-hidden className="mt-0.5 text-muted">
                  {h.channel === 'bot' ? (
                    <Bot className="size-4" />
                  ) : h.channel === 'copy' ? (
                    <Copy className="size-4" />
                  ) : (
                    <MessageCircle className="size-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={storyPath(h.clusterId)}
                    className="text-sm font-medium hover:underline"
                  >
                    {h.title}
                  </Link>
                  <p className="mt-0.5 text-xs text-muted">
                    {h.channel === 'bot'
                      ? 'Posted by the bot'
                      : `Shared by ${h.nickname ?? 'someone'}`}
                    {h.channel === 'copy' ? ' (copied)' : ''} · <TimeAgo iso={h.at} />
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        {last && history.length === HISTORY_PAGE && (
          <Link
            href={`/group?before=${encodeURIComponent(last.at)}`}
            className="mt-4 inline-flex min-h-9 items-center rounded-md border border-border px-4 text-sm hover:bg-surface-2"
          >
            Older shares
          </Link>
        )}
      </section>
    </div>
  );
}
