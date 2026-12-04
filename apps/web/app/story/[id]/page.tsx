import { getStory, isStoryId, type StoryLookup } from '@dailytea/core/feed';
import { reactionState } from '@dailytea/core/group';
import {
  CATEGORY_SHORT,
  DEVICE_COOKIE,
  isDeviceId,
  REACTION_META,
  type StoryDetail,
  type StorySource,
} from '@dailytea/core/shared';
import { ArrowLeft, Copy, MessageCircle } from 'lucide-react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import { CopyLinkButton } from '@/components/copy-link-button';
import { ExternalLink } from '@/components/external-link';
import { HotMeter } from '@/components/hot-meter';
import { ReactionBar } from '@/components/reactions';
import { ShareButton, SharedNote } from '@/components/share-buttons';
import { StoryCard } from '@/components/story-card';
import { StoryChat } from '@/components/story-chat';
import { SummaryPanel } from '@/components/summary-panel';
import { StoryImage } from '@/components/story-image';
import { TimeAgo } from '@/components/time-ago';
import { WhyHotChips } from '@/components/why-hot';
import { categoryHref, entityHref, faviconSrc, storyPath } from '@/lib/links';

type Params = { params: Promise<{ id: string }> };

/** One lookup per request, shared by the metadata and the page. */
const loadStory = cache(async (id: string): Promise<StoryLookup> =>
  isStoryId(id) ? getStory(id) : { kind: 'missing' },
);

function describe(s: StoryDetail): string {
  if (s.excerpt) return s.excerpt;
  const outlets = s.outlets.map((o) => o.name).join(', ');
  return `Covered by ${s.sourceCount} ${s.sourceCount === 1 ? 'source' : 'sources'}${outlets ? `: ${outlets}` : ''}.`;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const found = await loadStory((await params).id);
  if (found.kind !== 'story') return { title: 'Story not found' };
  const s = found.story;
  const description = describe(s);
  return {
    title: s.title,
    description,
    alternates: { canonical: storyPath(s.id) },
    openGraph: {
      type: 'article',
      title: s.title,
      description,
      url: storyPath(s.id),
      publishedTime: s.storyAt,
    },
    twitter: { card: 'summary', title: s.title, description },
  };
}

export default async function StoryPage({ params }: Params) {
  const found = await loadStory((await params).id);
  if (found.kind === 'merged') permanentRedirect(storyPath(found.id));
  if (found.kind === 'missing') notFound();
  const s = found.story;
  const outletName = s.outlet || s.outletDomain;
  // This device's own reactions (its id cookie is set by the first API call it made).
  const device = (await cookies()).get(DEVICE_COOKIE)?.value;
  const reactions = await reactionState(s.id, isDeviceId(device) ? device : null);

  return (
    <article aria-labelledby="story-title" className="mx-auto mt-5 max-w-3xl">
      <Link
        href="/"
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-sm text-muted hover:text-fg"
      >
        <ArrowLeft aria-hidden className="size-4" /> All stories
      </Link>

      <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <Link
          href={categoryHref(s.category)}
          className="inline-flex min-h-6 items-center rounded px-1.5 font-mono text-[11px] ring-1 ring-border hover:text-fg"
        >
          {CATEGORY_SHORT[s.category]}
        </Link>
        <span aria-hidden>·</span>
        <TimeAgo iso={s.storyAt} className="font-mono" />
        <span aria-hidden>·</span>
        <span className="font-mono">
          {s.sourceCount} {s.sourceCount === 1 ? 'source' : 'sources'}
        </span>
        {s.isPromotional && (
          <>
            <span aria-hidden>·</span>
            <span className="rounded px-1.5 font-mono text-[11px] ring-1 ring-border">
              Promotional
            </span>
          </>
        )}
      </p>

      <h1
        id="story-title"
        className="mt-2 text-2xl leading-tight font-semibold text-balance sm:text-3xl"
      >
        {s.title}
      </h1>

      {(s.whyHot.length > 0 || s.hotDisplay > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <WhyHotChips chips={s.whyHot} />
          {s.hotDisplay > 0 && <HotMeter value={s.hotDisplay} />}
        </div>
      )}

      {s.image && (
        <figure className="mt-5">
          <StoryImage story={s} className="aspect-[2/1] w-full rounded-xl" eager />
          <figcaption className="mt-1.5 text-xs text-muted">Image: {s.image.credit}</figcaption>
        </figure>
      )}

      {s.excerpt && (
        <figure className="mt-5 border-l-2 border-accent pl-3">
          <blockquote className="text-[15px] text-muted">
            <p>{s.excerpt}</p>
          </blockquote>
          <figcaption className="mt-1 text-xs text-muted">From {outletName}’s feed</figcaption>
        </figure>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {s.url && (
          <ExternalLink
            href={s.url}
            className="min-h-10 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            Read on {outletName}
          </ExternalLink>
        )}
        <ShareButton
          story={s}
          channel="whatsapp"
          className="min-h-10 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2"
        >
          <MessageCircle aria-hidden className="size-4" />
          Send to WhatsApp
        </ShareButton>
        <ShareButton
          story={s}
          channel="copy"
          className="min-h-10 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2"
        >
          <Copy aria-hidden className="size-4" />
          Copy message
        </ShareButton>
        <CopyLinkButton
          storyId={s.id}
          url={s.url}
          className="min-h-10 border border-border bg-surface px-3 text-sm"
        />
      </div>
      <SharedNote id={s.id} server={s.lastShared} className="mt-2 text-xs" />

      <section aria-labelledby="reactions-title" className="mt-7">
        <h2 id="reactions-title" className="text-sm font-semibold tracking-wide uppercase">
          Group reactions
        </h2>
        <ReactionBar
          storyId={s.id}
          counts={reactions.counts}
          mine={reactions.mine}
          className="mt-3"
        />
        {s.reactors.length > 0 && (
          <ul data-reactors className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {s.reactors.map((r, i) => (
              <li key={`${r.at}-${i}`}>
                <span className="text-fg">{r.nickname ?? 'Someone'}</span>{' '}
                <span aria-label={r.emojis.map((e) => REACTION_META[e].label).join(', ')}>
                  {r.emojis.map((e) => REACTION_META[e].glyph).join('')}
                </span>{' '}
                · <TimeAgo iso={r.at} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="summary-title" className="mt-8">
        <h2 id="summary-title" className="text-sm font-semibold tracking-wide uppercase">
          AI summary
        </h2>
        <SummaryPanel storyId={s.id} url={s.url} initial={s.summaries} className="mt-3" />
      </section>

      <section aria-labelledby="ask-title" className="mt-8">
        <h2 id="ask-title" className="text-sm font-semibold tracking-wide uppercase">
          Ask about this story
        </h2>
        <StoryChat storyId={s.id} className="mt-3" />
      </section>

      <section aria-labelledby="coverage-title" className="mt-9">
        <h2 id="coverage-title" className="text-sm font-semibold tracking-wide uppercase">
          Coverage <span className="font-mono font-normal text-muted">· {s.sourceCount}</span>
        </h2>
        <ol className="mt-3 divide-y divide-border rounded-lg border border-border bg-surface">
          {s.sources.map((src) => (
            <SourceRow key={src.articleId} source={src} />
          ))}
        </ol>
        {s.sources.length < s.sourceCount && (
          <p className="mt-2 text-xs text-muted">Showing the first {s.sources.length} articles.</p>
        )}
      </section>

      {s.discussions.length > 0 && (
        <section aria-labelledby="discussion-title" className="mt-9">
          <h2 id="discussion-title" className="text-sm font-semibold tracking-wide uppercase">
            Discussion
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {s.discussions.map((d) => (
              <li key={d.url}>
                <ExternalLink
                  href={d.url}
                  className="min-h-10 rounded-md border border-border bg-surface px-3 text-sm hover:bg-surface-2"
                >
                  {d.label}
                  {d.stats && <span className="font-mono text-xs text-muted">· {d.stats}</span>}
                </ExternalLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(s.entities.length > 0 || s.tags.length > 0) && (
        <section aria-labelledby="topics-title" className="mt-9">
          <h2 id="topics-title" className="text-sm font-semibold tracking-wide uppercase">
            In this story
          </h2>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {s.entities.map((e) => (
              <li key={`e:${e}`}>
                <Link
                  href={entityHref(e)}
                  className="inline-flex min-h-8 items-center rounded-full border border-border bg-surface px-3 text-sm hover:bg-surface-2"
                >
                  {e}
                </Link>
              </li>
            ))}
            {s.tags.map((t) => (
              <li
                key={`t:${t}`}
                className="inline-flex min-h-8 items-center rounded-full px-3 font-mono text-xs text-muted ring-1 ring-border"
              >
                #{t}
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.related.length > 0 && (
        <section aria-labelledby="related-title" className="mt-9">
          <h2 id="related-title" className="text-sm font-semibold tracking-wide uppercase">
            Related stories
          </h2>
          <ul className="mt-3 space-y-3">
            {s.related.map((r) => (
              <li key={r.id}>
                <StoryCard story={r} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

function SourceRow({ source }: { source: StorySource }) {
  const via = source.via && !source.via.toLowerCase().startsWith(source.outlet.toLowerCase());
  return (
    <li className="flex gap-3 p-3">
      {source.domain ? (
        // eslint-disable-next-line @next/next/no-img-element -- 16 px icon from our cached proxy
        <img
          src={faviconSrc(source.domain)}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          decoding="async"
          className="mt-0.5 size-4 shrink-0 rounded-[4px] bg-surface-2"
        />
      ) : (
        <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-[4px] bg-surface-2" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">
          <span className="font-medium text-fg">{source.outlet || source.domain}</span>
          {source.publishedAt && (
            <>
              {' · '}
              <TimeAgo iso={source.publishedAt} className="font-mono" />
            </>
          )}
          {via && <> · via {source.via}</>}
          {source.representative && <span className="sr-only"> (headline source)</span>}
        </p>
        <ExternalLink
          href={source.url}
          icon={false}
          className="mt-0.5 text-sm leading-snug hover:underline"
        >
          {source.title}
        </ExternalLink>
      </div>
    </li>
  );
}
