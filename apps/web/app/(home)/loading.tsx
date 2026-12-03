import { StoryCardSkeleton } from '@/components/story-card';
import { Top5Skeleton } from '@/components/top5-strip';

export default function Loading() {
  return (
    <div role="status" aria-label="Loading stories">
      <Top5Skeleton />
      <div className="mt-8 space-y-3">
        {Array.from({ length: 6 }, (_, i) => (
          <StoryCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
