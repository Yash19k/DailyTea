import type { SourceDefinition } from './types';

/**
 * Every source, as data (SPEC §3.2). URLs verified with `pnpm sources:check` on
 * 2026-12-03; replacements found for YourStory and ET Tech (see CLAUDE.md).
 *
 * Cadence: news feeds every 20 min; lab blogs / scrapes / daily lists hourly. The
 * dispatcher stretches everything to ≥60 min between 00:00 and 07:00 IST.
 * Excluded by design (SPEC §3.1): Reddit, X/Twitter, LinkedIn, NewsAPI.org.
 */

const rss = (
  id: string,
  name: string,
  url: string,
  defaultCategory: SourceDefinition['defaultCategory'],
  weight: number,
  extra: Partial<SourceDefinition> = {},
): SourceDefinition => ({
  id,
  name,
  type: 'rss',
  url,
  defaultCategory,
  weight,
  enabled: true,
  fetchEveryMinutes: 20,
  maxItemsPerRun: 30,
  ...extra,
});

const googleNews = (
  id: string,
  query: string,
  defaultCategory: SourceDefinition['defaultCategory'],
): SourceDefinition => ({
  id,
  name: `Google News: ${query}`,
  type: 'google_news',
  url: `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:1d`)}&hl=en-IN&gl=IN&ceid=IN:en`,
  homepage: 'https://news.google.com',
  defaultCategory,
  weight: 0.6,
  enabled: true,
  fetchEveryMinutes: 30,
  maxItemsPerRun: 25,
  config: { query, maxAgeHours: 36 },
});

export const SOURCES: SourceDefinition[] = [
  // ── Publishers (RSS/Atom) ───────────────────────────────────────────────────
  rss('techcrunch', 'TechCrunch', 'https://techcrunch.com/feed/', 'Startups & Funding', 1.2),
  rss(
    'techcrunch-ai',
    'TechCrunch AI',
    'https://techcrunch.com/category/artificial-intelligence/feed/',
    'AI & LLMs',
    1.2,
  ),
  rss('the-verge', 'The Verge', 'https://www.theverge.com/rss/index.xml', 'Big Tech', 1.1),
  rss(
    'ars-technica',
    'Ars Technica',
    'https://feeds.arstechnica.com/arstechnica/index',
    'Big Tech',
    1.2,
  ),
  rss('wired', 'Wired', 'https://www.wired.com/feed/rss', 'Big Tech', 1.0),
  rss(
    'mit-tech-review',
    'MIT Technology Review',
    'https://www.technologyreview.com/feed/',
    'AI & LLMs',
    1.3,
  ),
  // Disabled: answers 429 to our honest bot User-Agent (2026-12-03). We don't spoof UAs;
  // re-enable from /admin if it starts serving feed readers again.
  rss(
    'venturebeat-ai',
    'VentureBeat AI',
    'https://venturebeat.com/category/ai/feed/',
    'AI & LLMs',
    1.0,
    {
      enabled: false,
    },
  ),
  rss(
    'the-register',
    'The Register',
    'https://www.theregister.com/headlines.atom',
    'Big Tech',
    0.9,
  ),
  rss('engadget', 'Engadget', 'https://www.engadget.com/rss.xml', 'Gadgets & Hardware', 0.8),
  rss('404-media', '404 Media', 'https://www.404media.co/rss/', 'Big Tech', 1.0),
  rss(
    'simon-willison',
    "Simon Willison's blog",
    'https://simonwillison.net/atom/everything/',
    'AI & LLMs',
    1.2,
    {
      maxItemsPerRun: 15,
    },
  ),
  // Editor-curated front page of the day's most important tech stories.
  // Editors' pick of the day's most important tech stories: a story it carries gains a
  // high-authority outlet. Headlines are cleaned and pages never fetched (config.aggregator).
  rss('techmeme', 'Techmeme', 'https://www.techmeme.com/feed.xml', 'Big Tech', 1.4, {
    config: { aggregator: true },
  }),
  rss(
    'bbc-tech',
    'BBC Technology',
    'https://feeds.bbci.co.uk/news/technology/rss.xml',
    'Big Tech',
    1.2,
  ),
  rss(
    'guardian-tech',
    'The Guardian – Technology',
    'https://www.theguardian.com/technology/rss',
    'Big Tech',
    1.1,
  ),
  rss(
    'cnbc-tech',
    'CNBC Technology',
    'https://www.cnbc.com/id/19854910/device/rss/rss.html',
    'Big Tech',
    1.1,
  ),
  rss(
    'bloomberg-tech',
    'Bloomberg Technology',
    'https://feeds.bloomberg.com/technology/news.rss',
    'Big Tech',
    1.3,
  ),
  rss(
    'ieee-spectrum',
    'IEEE Spectrum',
    'https://spectrum.ieee.org/feeds/feed.rss',
    'Gadgets & Hardware',
    1.1,
  ),
  rss('the-decoder', 'The Decoder', 'https://the-decoder.com/feed/', 'AI & LLMs', 1.0),

  // ── AI labs & company blogs (official) ──────────────────────────────────────
  rss('openai-news', 'OpenAI News', 'https://openai.com/news/rss.xml', 'AI & LLMs', 1.5, {
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    // ~1,400 items / 870 KB: only look at the last 3 days.
    config: { official: true, org: 'OpenAI', maxAgeHours: 72 },
  }),
  rss(
    'deepmind-blog',
    'Google DeepMind blog',
    'https://deepmind.google/blog/rss.xml',
    'AI & LLMs',
    1.5,
    {
      fetchEveryMinutes: 60,
      maxItemsPerRun: 20,
      config: { official: true, org: 'Google DeepMind', maxAgeHours: 7 * 24 },
    },
  ),
  rss(
    'google-ai-blog',
    'Google AI blog',
    'https://blog.google/technology/ai/rss/',
    'AI & LLMs',
    1.3,
    {
      fetchEveryMinutes: 60,
      maxItemsPerRun: 20,
      config: { official: true, org: 'Google', maxAgeHours: 7 * 24 },
    },
  ),
  rss('hf-blog', 'Hugging Face blog', 'https://huggingface.co/blog/feed.xml', 'AI & LLMs', 1.2, {
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    config: { official: true, org: 'Hugging Face', maxAgeHours: 7 * 24 },
  }),
  rss('nvidia-blog', 'NVIDIA blog', 'https://blogs.nvidia.com/feed/', 'Gadgets & Hardware', 1.1, {
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    config: { official: true, org: 'NVIDIA', maxAgeHours: 7 * 24 },
  }),
  rss('github-blog', 'GitHub blog', 'https://github.blog/feed/', 'Dev Tools & Open Source', 1.0, {
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    config: { official: true, org: 'GitHub', maxAgeHours: 7 * 24 },
  }),
  rss(
    'aws-whats-new',
    "AWS What's New",
    'https://aws.amazon.com/about-aws/whats-new/recent/feed/',
    'Cloud & AWS',
    1.0,
    {
      maxItemsPerRun: 40,
      config: {
        official: true,
        org: 'AWS',
        maxAgeHours: 48,
        // High volume: keep notable launches only, max 8/day (SPEC §3.2).
        maxPerDay: 8,
        skipTitlePatterns: [
          '(now|generally) available in (the )?(additional|more|new|\\w+ \\(.+\\)|AWS GovCloud)',
          'instances? (are|is) now available in',
          'expands? (availability|support)? ?to (additional|more|new) (AWS )?regions?',
          'now (available|supported) in (\\d+|additional|more) (AWS )?regions?',
          '^AWS Marketplace now',
        ],
      },
    },
  ),
  rss(
    'aws-ml-blog',
    'AWS Machine Learning blog',
    'https://aws.amazon.com/blogs/machine-learning/feed/',
    'Cloud & AWS',
    1.0,
    {
      fetchEveryMinutes: 60,
      maxItemsPerRun: 20,
      config: { official: true, org: 'AWS', maxAgeHours: 7 * 24 },
    },
  ),

  // ── India ───────────────────────────────────────────────────────────────────
  rss('inc42', 'Inc42', 'https://inc42.com/feed/', 'India Tech', 1.1),
  rss('yourstory', 'YourStory', 'https://yourstory.com/feed', 'India Tech', 1.0),
  rss(
    'et-tech',
    'ET Tech (Economic Times)',
    'https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms',
    'India Tech',
    1.0,
  ),
  rss(
    'analytics-india-mag',
    'Analytics India Magazine',
    'https://analyticsindiamag.com/feed/',
    'AI & LLMs',
    1.0,
  ),
  rss(
    'mint-tech',
    'Mint – Technology',
    'https://www.livemint.com/rss/technology',
    'India Tech',
    1.0,
  ),
  rss('medianama', 'MediaNama', 'https://www.medianama.com/feed/', 'Policy & Regulation', 1.0),
  // 403 to our honest UA (2026-12-04): kept off, like VentureBeat.
  rss(
    'moneycontrol-tech',
    'Moneycontrol – Technology',
    'https://www.moneycontrol.com/rss/technology.xml',
    'India Tech',
    1.0,
    { enabled: false },
  ),
  // 403 to our honest UA (2026-12-04).
  rss(
    'business-standard-tech',
    'Business Standard – Technology',
    'https://www.business-standard.com/rss/technology-108.rss',
    'India Tech',
    1.0,
    { enabled: false },
  ),
  rss('entrackr', 'Entrackr', 'https://entrackr.com/rss', 'Startups & Funding', 1.0),
  rss(
    'the-hindu-tech',
    'The Hindu – Technology',
    'https://www.thehindu.com/sci-tech/technology/feeder/default.rss',
    'India Tech',
    1.0,
  ),
  rss(
    'apple-newsroom',
    'Apple Newsroom',
    'https://www.apple.com/newsroom/rss-feed.rss',
    'Big Tech',
    1.3,
    {
      fetchEveryMinutes: 60,
      maxItemsPerRun: 20,
      config: { official: true, org: 'Apple', maxAgeHours: 7 * 24 },
    },
  ),
  // The old /ai/feed/ answers 410; the official blog's main feed covers AI too.
  rss(
    'microsoft-blog',
    'Official Microsoft Blog',
    'https://blogs.microsoft.com/feed/',
    'Big Tech',
    1.2,
    {
      fetchEveryMinutes: 60,
      maxItemsPerRun: 20,
      config: { official: true, org: 'Microsoft', maxAgeHours: 7 * 24 },
    },
  ),

  // ── Official AI-lab pages without RSS (brittle scrapes) ──────────────────────
  {
    id: 'anthropic-news',
    name: 'Anthropic News',
    type: 'scrape_list',
    url: 'https://www.anthropic.com/news',
    defaultCategory: 'AI & LLMs',
    weight: 1.5,
    enabled: true,
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    config: {
      official: true,
      org: 'Anthropic',
      brittle: true,
      linkPattern: '^/news/[a-z0-9-]+$',
      maxAgeHours: 14 * 24,
    },
  },
  {
    id: 'meta-ai-blog',
    name: 'Meta AI blog',
    type: 'scrape_list',
    url: 'https://ai.meta.com/blog/',
    defaultCategory: 'AI & LLMs',
    weight: 1.4,
    enabled: true,
    fetchEveryMinutes: 60,
    maxItemsPerRun: 20,
    config: {
      official: true,
      org: 'Meta AI',
      brittle: true,
      linkPattern: '^/blog/[a-z0-9-]+/?$',
      ariaLabelPrefix: 'Read ',
      maxAgeHours: 14 * 24,
    },
  },

  // ── Community & engagement ──────────────────────────────────────────────────
  {
    id: 'hacker-news',
    name: 'Hacker News',
    type: 'hn',
    url: 'https://hn.algolia.com/api/v1/search?tags=front_page',
    homepage: 'https://news.ycombinator.com',
    defaultCategory: 'Dev Tools & Open Source',
    weight: 0.9,
    enabled: true,
    fetchEveryMinutes: 20,
    maxItemsPerRun: 80,
    config: { aggregator: true, minPoints: 40 },
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    type: 'bluesky',
    url: 'https://bsky.social',
    homepage: 'https://bsky.app',
    defaultCategory: 'AI & LLMs',
    weight: 0.6,
    enabled: true,
    fetchEveryMinutes: 30,
    maxItemsPerRun: 60,
    // Thin articles are only created for links with real traction.
    config: { aggregator: true, minLikesForNew: 25, minRepostsForNew: 8 },
  },
  {
    id: 'lobsters',
    name: 'Lobsters',
    type: 'json_api',
    url: 'https://lobste.rs/hottest.json',
    homepage: 'https://lobste.rs',
    defaultCategory: 'Dev Tools & Open Source',
    weight: 0.7,
    enabled: true,
    fetchEveryMinutes: 30,
    maxItemsPerRun: 25,
    config: { aggregator: true, kind: 'lobsters' },
  },
  {
    id: 'devto',
    name: 'DEV Community',
    type: 'json_api',
    url: 'https://dev.to/api/articles?top=1&per_page=30',
    homepage: 'https://dev.to',
    defaultCategory: 'Dev Tools & Open Source',
    weight: 0.5,
    enabled: true,
    fetchEveryMinutes: 60,
    maxItemsPerRun: 30,
    config: { kind: 'devto', maxAgeHours: 48 },
  },

  // ── Research & open source daily lists ──────────────────────────────────────
  {
    id: 'hf-papers',
    name: 'HF Daily Papers',
    type: 'hf_papers',
    url: 'https://huggingface.co/api/daily_papers',
    homepage: 'https://huggingface.co/papers',
    defaultCategory: 'Research',
    weight: 1.0,
    enabled: true,
    fetchEveryMinutes: 60,
    maxItemsPerRun: 10,
    // Top 10/day by upvotes; the cap leaves room for late risers to replace early picks.
    config: { topN: 10, maxPerDay: 12, minUpvotes: 3 },
  },
  {
    id: 'github-trending',
    name: 'GitHub Trending',
    type: 'github_trending',
    url: 'https://github.com/trending',
    homepage: 'https://github.com/trending',
    defaultCategory: 'Dev Tools & Open Source',
    weight: 0.9,
    enabled: true,
    fetchEveryMinutes: 60,
    maxItemsPerRun: 10,
    config: {
      pages: [
        'https://github.com/trending', // defaults to daily; robots.txt disallows /*?since=*
        'https://github.com/trending/python',
        'https://github.com/trending/typescript',
      ],
      topN: 10,
      maxPerDay: 12,
    },
  },

  // ── World tech catch-all (discovery + coverage counting) ────────────────────
  googleNews('gnews-ai', 'artificial intelligence', 'AI & LLMs'),
  googleNews('gnews-labs', 'OpenAI OR Anthropic OR Gemini', 'AI & LLMs'),
  googleNews('gnews-india-funding', 'AI startup funding India', 'India Tech'),
  googleNews('gnews-nvidia', 'Nvidia', 'Gadgets & Hardware'),
  googleNews('gnews-security', 'cybersecurity breach', 'Security'),
  {
    // Google News' own Technology front page for India: what its editors and ranking put on top.
    ...googleNews('gnews-tech-top', 'technology', 'Big Tech'),
    name: 'Google News: Technology (India top stories)',
    url: 'https://news.google.com/rss/topics/CAAqKggKIiRDQkFTRlFvSUwyMHZNRGRqTVhZU0JXVnVMVWxPR2dKSlRpZ0FQAQ?hl=en-IN&gl=IN&ceid=IN:en',
    weight: 0.8,
  },
];

/**
 * Publisher display names where the feed name isn't the outlet (one publisher can have
 * several feeds). Merged into `config.outlet` at seed time.
 */
export const OUTLET_NAMES: Record<string, string> = {
  'techcrunch-ai': 'TechCrunch',
  'venturebeat-ai': 'VentureBeat',
  'simon-willison': 'Simon Willison',
  'openai-news': 'OpenAI',
  'deepmind-blog': 'Google DeepMind',
  'google-ai-blog': 'Google',
  'hf-blog': 'Hugging Face',
  'nvidia-blog': 'NVIDIA',
  'github-blog': 'GitHub',
  'aws-whats-new': 'AWS',
  'aws-ml-blog': 'AWS',
  'et-tech': 'ET Tech',
  'mint-tech': 'Mint',
  'anthropic-news': 'Anthropic',
  'meta-ai-blog': 'Meta AI',
  'bbc-tech': 'BBC',
  'guardian-tech': 'The Guardian',
  'cnbc-tech': 'CNBC',
  'bloomberg-tech': 'Bloomberg',
  'moneycontrol-tech': 'Moneycontrol',
  'business-standard-tech': 'Business Standard',
  'the-hindu-tech': 'The Hindu',
  'apple-newsroom': 'Apple',
  'microsoft-blog': 'Microsoft',
};

export function getSourceDefinition(slug: string): SourceDefinition | undefined {
  return SOURCES.find((s) => s.id === slug);
}

/** Config as stored in the DB: the definition's config plus its outlet display name. */
export function seedConfigFor(def: SourceDefinition): Record<string, unknown> {
  return { ...def.config, outlet: def.config?.outlet ?? OUTLET_NAMES[def.id] ?? def.name };
}
