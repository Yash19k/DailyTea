import { userAgent } from '@dailytea/core/env';
import { getSourcesHealth } from '@dailytea/core/feed';
import { CHIP_THRESHOLDS } from '@dailytea/core/ranking';
import { getSetting } from '@dailytea/core/settings';
import {
  CATEGORY_SHORT,
  type Category,
  type SourceHealth,
  type SourceHealthStatus,
} from '@dailytea/core/shared';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ExternalLink } from '@/components/external-link';
import { TimeAgo } from '@/components/time-ago';
import { cn } from '@/lib/utils';

export const metadata: Metadata = {
  title: 'About',
  description:
    'How DailyTea collects, merges and ranks AI and tech news, and the live health of every source.',
};

const STATUS_LABEL: Record<SourceHealthStatus, string> = {
  ok: 'OK',
  quiet: 'Quiet',
  empty: 'Empty',
  skipped: 'Skipped',
  failing: 'Failing',
  disabled: 'Off',
};

const TYPE_LABEL: Record<string, string> = {
  rss: 'Feed',
  scrape_list: 'Page',
  hn: 'Hacker News',
  bluesky: 'Bluesky',
  hf_papers: 'HF Papers',
  github_trending: 'GitHub',
  google_news: 'Google News',
  json_api: 'API',
};

export default async function AboutPage() {
  const [sources, weights, boosts] = await Promise.all([
    getSourcesHealth(),
    getSetting('ranking_weights'),
    getSetting('topic_boosts'),
  ]);
  const active = sources.filter((s) => s.status !== 'disabled');
  const healthy = active.filter((s) => s.status !== 'failing').length;
  const boosted = (Object.entries(boosts) as [Category, number][])
    .filter(([, b]) => b > 1)
    .sort((a, b) => b[1] - a[1]);
  const t = CHIP_THRESHOLDS;

  return (
    <div className="mx-auto mt-6 max-w-3xl">
      <h1 className="text-2xl font-semibold">About DailyTea</h1>
      <p className="mt-2 text-muted">
        DailyTea watches {active.length} sources for AI and tech news, merges the same story from
        different outlets into one card, ranks what’s hot and says why, and makes the best of it
        easy to share with our WhatsApp group.
      </p>

      <Section id="how" title="How it works">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong>Collect.</strong> Every 30 minutes (every 2 hours overnight) we read the feeds
            and public APIs of AI labs, tech outlets, Hacker News, Bluesky, Hugging Face Papers and
            GitHub Trending.
          </li>
          <li>
            <strong>Merge.</strong> Articles about the same event become one story, matched on what
            the headline means (AI embeddings) and on shared words and names. That is where “Covered
            by 8 sources” comes from.
          </li>
          <li>
            <strong>Sort.</strong> An AI model files each story under a category, keeps off-topic
            items out of the feed, and flags ads, which rank lower and are labelled.
          </li>
          <li>
            <strong>Rank.</strong> A few minutes after each collection, each story gets a hot score
            (below) and up to three chips saying why it’s hot.
          </li>
        </ol>
      </Section>

      <Section id="ranking" title="How ranking works">
        <p>A story’s hot score adds up evidence that people care about it:</p>
        <ul className="mt-3 space-y-2">
          <Term name="Coverage">
            how many different outlets report it. One outlet on its own adds nothing; each
            additional one adds less than the last (logarithmic).
          </Term>
          <Term name="Engagement">
            Hacker News points and comments, Bluesky reposts and replies, Lobsters votes, GitHub
            stars today and Hugging Face upvotes.
          </Term>
          <Term name="Authority">
            official lab and company blogs and established outlets count a little more than
            aggregators and community sites.
          </Term>
          <Term name="Momentum">outlets that picked the story up in the last two hours.</Term>
          <Term name="Importance">
            how big the event itself is, rated 1–5 by the AI when it sorts the story: a frontier
            model launch or a billion-dollar deal rises before other outlets catch up, minor tips
            sink.
          </Term>
          <Term name="Freshness">
            the total is divided by the story’s age, so a big story stays near the top for about a
            day while a small one fades within hours.
          </Term>
          <Term name="Topic">
            {boosted
              .map(([c, b]) => `${CATEGORY_SHORT[c]} ×${b.toFixed(2).replace(/0$/, '')}`)
              .join(', ')}
            , matching what the group cares about. Promotional stories are halved.
          </Term>
        </ul>
        <pre className="relative mt-4 overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-muted">
          {`raw = ${weights.coverage}·ln(outlets) + ${weights.engagement}·engagement
    + ${weights.authority}·(authority − 1) + ${weights.momentum}·ln(1 + new outlets in 2 h)
    + ${weights.importance}·(importance − 3) / 2
hot = max(0, raw) × topic × promo / (age_hours + 2)^${weights.gravity}`}
        </pre>
        <p className="mt-4">
          The meter on each card (0–100) is the story’s percentile among the last 48 hours’ stories
          that have any signal, so 97 means “hotter than 97% of them”.
        </p>
        <p className="mt-4">The chips, most significant first:</p>
        <ul className="mt-2 grid gap-1.5 text-sm sm:grid-cols-2">
          <Chip>Covered by N sources · N ≥ {t.coverage}</Chip>
          <Chip>🔥 points · comments on HN</Chip>
          <Chip>Buzzing on Bluesky · ≥ {t.bskyReposts} reposts</Chip>
          <Chip>Rising fast · +{t.risingSources} or more sources in 2 h</Chip>
          <Chip>Official · from the lab or company itself</Chip>
          <Chip>★ today on GitHub · ≥ {t.ghStarsToday}</Chip>
          <Chip>Upvotes on HF Papers · ≥ {t.hfUpvotes}</Chip>
          <Chip>
            Just in · under {t.justInHours} h old with ≥ {t.justInSources} sources
          </Chip>
        </ul>
      </Section>

      <Section id="sources" title="Sources">
        <p>
          {healthy} of {active.length} active sources are healthy right now.{' '}
          <span className="text-muted">
            Quiet means nothing new since the last check; empty means the source returned no items.
          </span>
        </p>
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border bg-surface">
          {sources.map((s) => (
            <SourceItem key={s.slug} source={s} />
          ))}
        </ul>
      </Section>

      <Section id="publishers" title="For publishers: DailyTeaBot">
        <p>
          Our fetcher identifies itself as{' '}
          <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs break-all">
            {userAgent()}
          </code>
          .
        </p>
        <ul className="mt-3 list-disc space-y-2 pl-5">
          <li>
            We read public feeds and APIs the way a feed reader does, at most every 20 minutes per
            source, with conditional requests so unchanged feeds cost you almost nothing.
          </li>
          <li>
            Pages we crawl (listing pages, and article text used privately to write summaries)
            follow robots.txt, which we re-read daily. Disallow <code>DailyTeaBot</code> to opt out.
          </li>
          <li>
            We show only your headline, your outlet name, an excerpt of at most 30 words from your
            feed and an AI summary, never the article itself, and we always link to the original.
          </li>
          <li>When a site answers 403 or 429 we stop fetching it; we never work around a block.</li>
        </ul>
      </Section>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-10 scroll-mt-6">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {title}
      </h2>
      <div className="mt-3 text-[15px] leading-relaxed">{children}</div>
    </section>
  );
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li>
      <strong>{name}:</strong> {children}
    </li>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <li className="rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-muted">
      {children}
    </li>
  );
}

function SourceItem({ source: s }: { source: SourceHealth }) {
  const tone = s.status === 'ok' ? 'text-ok' : s.status === 'failing' ? 'text-bad' : 'text-muted';
  return (
    <li className="flex items-start gap-3 p-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          {s.homepage ? (
            <ExternalLink href={s.homepage} icon={false} className="font-medium hover:underline">
              {s.name}
            </ExternalLink>
          ) : (
            <span className="font-medium">{s.name}</span>
          )}
          <span className="ml-2 font-mono text-[11px] text-muted">
            {TYPE_LABEL[s.type] ?? s.type}
            {s.official ? ' · official' : ''}
          </span>
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {s.lastFetchedAt ? (
            <>
              Checked <TimeAgo iso={s.lastFetchedAt} />
            </>
          ) : (
            'Not checked yet'
          )}
          {' · '}
          {s.articles24h} {s.articles24h === 1 ? 'article' : 'articles'} in 24 h
          {s.note ? ` · ${s.note}` : ''}
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-border',
          tone,
          s.status === 'disabled' && 'line-through',
        )}
      >
        {STATUS_LABEL[s.status]}
      </span>
    </li>
  );
}
