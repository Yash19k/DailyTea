import { getFeed, getTop5 } from '@techpulse/core/feed';
import { feedFiltersKey, parseFeedFilters } from '@techpulse/core/shared';
import { Feed } from '@/components/feed';
import { FeedControls } from '@/components/feed-controls';
import { Top5Strip } from '@/components/top5-strip';
import { requestTime } from '@/lib/server';

type SearchParams = Record<string, string | string[] | undefined>;

export default async function HomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const filters = parseFeedFilters(await searchParams);
  const [page, top5] = await Promise.all([getFeed(filters), getTop5()]);
  return (
    <>
      <h1 className="sr-only">TechPulse: today’s AI and tech news</h1>
      <Top5Strip top5={top5} />
      <section id="feed" aria-labelledby="feed-title" className="mt-6">
        <h2 id="feed-title" className="sr-only">
          All stories
        </h2>
        <FeedControls />
        <Feed initialPage={page} initialKey={feedFiltersKey(filters)} renderedAt={requestTime()} />
      </section>
    </>
  );
}
