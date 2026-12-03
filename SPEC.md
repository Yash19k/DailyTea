# Build "DailyTea": an AI & tech news radar for our WhatsApp group

> Renamed from TechPulse to **DailyTea** on 2026-12-04; the requirements are unchanged.

> **How to use this file:** create an empty folder, save this file in it as `SPEC.md`, open Claude Code there and say:
> *"Read SPEC.md fully and build the project, following section 0 exactly."*
> ("DailyTea" is a working name. Rename it anywhere you like.)

---

## 0. How you (Claude Code) should work. Read this first.

You are building a production-quality side project from an empty folder. Work like a senior full-stack engineer who ships.

1. **Plan first.** Read this whole spec before writing code. Then write `PLAN.md`: the phases from section 15 broken into concrete tasks, the final folder tree, and an "Assumptions" list. Ask me a question only when something truly blocks you. Otherwise pick a sensible default, write it under "Assumptions" and keep going.
2. **Create `CLAUDE.md`** at the repo root with the stack, folder layout, every command (dev, test, lint, typecheck, ingest, deploy), coding conventions, and a "Gotchas" section. Update it whenever you learn something.
3. **Build phase by phase (section 15).** At the end of each phase, run typecheck, lint and tests. Then run the thing for real against live data and confirm the feature works. Fix what's broken and commit with a clear message. Never start a new phase on a broken build.
4. **Verify against reality, not memory.** Library APIs, LLM model IDs, RSS URLs, AWS runtimes and free-tier limits change. Check current docs and npm versions before you rely on them. Every source URL in this spec is a starting point: confirm it returns valid data. If one is dead, find the official replacement or drop it, and record that in `CLAUDE.md`.
5. **No secrets in git.** Use `.env.local` locally (git-ignored) and AWS SSM Parameter Store in production. Ship a complete `.env.example`.
6. **Stay cheap.** Target ₹0–₹500 a month. Every scheduled job and every LLM call needs a cap (section 12).
7. **Leave it better than a demo.** Handle errors and empty states, add loading skeletons, write tests for the core logic, and write a README someone else could follow.

---

## 1. What we're building

A mobile-first website that collects the latest AI and tech news from many sources every few minutes. It:

1. **merges duplicates:** one story covered by 8 outlets becomes one card that says "Covered by 8 sources";
2. **ranks stories by how hot they are**, using source coverage, engagement, source authority and freshness, and **explains why** each one is hot;
3. **summarizes any story** on demand in simple language;
4. **picks the 5 best stories to share today** with my friends' WhatsApp group, without repeating what we've already shared;
5. makes posting to WhatsApp **one tap**, with a ready-formatted message and a daily digest.

**Users:** me (the admin) plus my friends in one WhatsApp group: Indian CS undergrads interested in AI, cloud (especially AWS), dev tools and startups.
**There is no login.** Friends pick a nickname stored on their device (section 11.2). Admin-only actions are protected by an admin token.

**Product principles**
- Signal over noise. Being early and correct matters more than volume.
- Every number is explained: the "why it's hot" chips and the `/about` page show how ranking works.
- Honest AI: every AI output is labeled, grounded in the source text, and links to the original article.
- Fast on a phone, because sharing to WhatsApp happens from a phone.
- Cheap to run, and it degrades gracefully when any quota runs out.

---

## 2. Tech stack (already decided)

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces, TypeScript `strict` everywhere |
| Web | Next.js (latest stable, App Router), Tailwind CSS, shadcn/ui, lucide-react icons, TanStack Query where client fetching is needed |
| Web hosting | **AWS Amplify Hosting** (Next.js SSR) |
| Jobs / ingestion | **AWS Lambda** (Node.js, the newest LTS runtime Lambda supports; TypeScript bundled with esbuild), **EventBridge Scheduler** (`ScheduleV2` events with timezone `Asia/Kolkata`), **SQS** for fan-out |
| Infra as code | **AWS SAM** (`services/jobs/template.yaml`), region `ap-south-1` (Mumbai) |
| Database | PostgreSQL 16+ with **pgvector**, on a free serverless Postgres (Neon by default; Supabase also works). Use **Drizzle ORM** and drizzle-kit migrations. Locally, the Docker image `pgvector/pgvector`. |
| LLM | A provider-neutral `LLMProvider` interface. **Default: Google Gemini API (free tier)** via the official `@google/genai` SDK. Also add adapters for **Amazon Bedrock** (Converse API) and **OpenAI**, chosen with the `LLM_PROVIDER` env var. |
| Embeddings | A Gemini embedding model (768 dimensions) behind the same interface. Fall back to lexical clustering if it's unavailable. |
| Secrets | SSM Parameter Store (SecureString) under `/techpulse/prod/*` |
| Push | Web Push (VAPID) with the `web-push` package |
| Tests | Vitest (unit and integration), Playwright (e2e smoke) |
| Logging | pino, JSON logs |
| Optional WhatsApp bot | A separate Node service in Docker, **off by default** (section 10.3) |

All LLM model IDs come from env vars: `LLM_MODEL_FAST` is the cheapest current Flash-Lite-class model, used for classification and scoring; `LLM_MODEL_SMART` is the current Flash-class model, used for summaries, chat and the quiz; `EMBEDDING_MODEL` is the embedding model. Look up the current Gemini model IDs and put sensible defaults in `.env.example`.

### Folder layout

```
dailytea/
├─ apps/web/                  # Next.js site + API route handlers
├─ packages/core/             # all domain logic, framework-free and unit-testable
│  ├─ db/                     # drizzle schema, migrations, client (pooled)
│  ├─ sources/                # one fetcher per source type + sources.config.ts
│  ├─ pipeline/               # canonicalize, extract, embed, cluster, classify
│  ├─ ranking/                # hot score, why-hot, share picker, trends
│  ├─ llm/                    # LLMProvider interface, gemini/bedrock/openai adapters, prompts/, zod schemas
│  ├─ whatsapp/               # message formatters + share-link builders
│  └─ util/                   # http client (retries, timeouts, UA), rate limiter, logger, time (IST helpers)
├─ services/jobs/             # SAM app: thin Lambda handlers that call packages/core
│  └─ template.yaml
├─ services/wa-bot/           # OPTIONAL auto-post bot, not deployed unless I opt in
├─ scripts/                   # ingest-once, sources-check, seed, gen-vapid, calibrate-clusters
├─ docker-compose.yml         # local Postgres + pgvector
├─ CLAUDE.md  PLAN.md  README.md  .env.example
```

Lambda handlers and Next.js route handlers must stay **thin**. All real logic lives in `packages/core` so it can be tested and reused.

---

## 3. Sources

### 3.1 Excluded sources. Do NOT build these.

| Source | Why it's excluded |
|---|---|
| Reddit | Reddit stopped accepting new API access requests on Oct 31, 2026 and shut down its RSS feeds on Nov 13, 2026. There is no permitted way in for a new project. |
| X / Twitter | There is no free read access (it's pay-per-use per post read). Skipped for now, but keep fetchers pluggable so an `XSource` can be added later. |
| LinkedIn | Its API terms forbid using post data in feeds, and scraping breaks its ToS. |
| NewsAPI.org | Its free plan is for development only and not allowed in production. |

### 3.2 Included sources

Put every source in `packages/core/sources/sources.config.ts` as data: `{ id, name, type, url, defaultCategory, weight (0.5–1.5), enabled, fetchEveryMinutes, maxItemsPerRun }`. On first run, seed them into the `sources` table. After that the DB is the source of truth, and admin can toggle sources and change weights at runtime.

**Type `rss`**: RSS/Atom via a maintained parser. **Verify every URL** with `pnpm sources:check`.

| Name | URL to verify | Default category | Weight |
|---|---|---|---|
| TechCrunch | https://techcrunch.com/feed/ | Startups & Funding | 1.2 |
| TechCrunch AI | https://techcrunch.com/category/artificial-intelligence/feed/ | AI & LLMs | 1.2 |
| The Verge | https://www.theverge.com/rss/index.xml | Big Tech | 1.1 |
| Ars Technica | https://feeds.arstechnica.com/arstechnica/index | Big Tech | 1.2 |
| Wired | https://www.wired.com/feed/rss | Big Tech | 1.0 |
| MIT Technology Review | https://www.technologyreview.com/feed/ | AI & LLMs | 1.3 |
| VentureBeat AI | https://venturebeat.com/category/ai/feed/ | AI & LLMs | 1.0 |
| The Register | https://www.theregister.com/headlines.atom | Big Tech | 0.9 |
| Engadget | https://www.engadget.com/rss.xml | Gadgets & Hardware | 0.8 |
| 404 Media | https://www.404media.co/rss/ | Big Tech | 1.0 |
| Simon Willison's blog | https://simonwillison.net/atom/everything/ | AI & LLMs | 1.2 |
| OpenAI News | https://openai.com/news/rss.xml | AI & LLMs | 1.5 |
| Google DeepMind blog | https://deepmind.google/blog/rss.xml | AI & LLMs | 1.5 |
| Google AI blog | https://blog.google/technology/ai/rss/ | AI & LLMs | 1.3 |
| Hugging Face blog | https://huggingface.co/blog/feed.xml | AI & LLMs | 1.2 |
| NVIDIA blog | https://blogs.nvidia.com/feed/ | Gadgets & Hardware | 1.1 |
| GitHub blog | https://github.blog/feed/ | Dev Tools & Open Source | 1.0 |
| AWS What's New | https://aws.amazon.com/about-aws/whats-new/recent/feed/ | Cloud & AWS | 1.0 (high volume: keep only notable launches, max 8/day; let the classifier mark minor region or instance-type expansions as low-signal) |
| AWS Machine Learning blog | https://aws.amazon.com/blogs/machine-learning/feed/ | Cloud & AWS | 1.0 |
| Inc42 | https://inc42.com/feed/ | India Tech | 1.1 |
| YourStory | find the current official feed | India Tech | 1.0 |
| ET Tech (Economic Times) | find the current tech RSS on economictimes.indiatimes.com/rss.cms | India Tech | 1.0 |
| Analytics India Magazine | https://analyticsindiamag.com/feed/ | AI & LLMs | 1.0 |
| Mint – Technology | https://www.livemint.com/rss/technology | India Tech | 1.0 |
| MediaNama | https://www.medianama.com/feed/ | Policy & Regulation | 1.0 |

**Type `scrape_list`**, for official AI-lab news pages without RSS. Parse the listing page with cheerio to get title, URL and date. Respect robots.txt. Mark these as brittle and alert in admin if parsing returns 0 items.
- Anthropic News: https://www.anthropic.com/news (weight 1.5)
- Meta AI blog: https://ai.meta.com/blog/ (weight 1.4)

**Type `hn`** (Hacker News, free and no key):
- Primary: the Algolia HN API (`https://hn.algolia.com/api/v1/search?tags=front_page`, plus `search_by_date?tags=story&numericFilters=points>40` for the last 24h). It returns url, points and num_comments in one call.
- Fallback: the official Firebase API (`https://hacker-news.firebaseio.com/v0/topstories.json` and `/item/{id}.json`).
- Each HN story becomes an article whose `canonical_url` is the **target URL**, so it merges with publisher coverage. Store `hn_item_id`, points and comments as engagement. Ask HN and Show HN posts without a URL link to the HN thread.

**Type `bluesky`**, for social buzz in place of X. Use the `@atproto/api` SDK and log in with `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD` (an app password, never the main password). Post search needs auth, and unauthenticated calls can return 403 from cloud IPs.
- `app.bsky.feed.searchPosts` with sort=top over the last 24h, for a configurable list of queries (e.g. `AI`, `LLM`, `OpenAI`, `Anthropic`, `Gemini`, `open source model`, `AWS`).
- `app.bsky.feed.getAuthorFeed` for a watchlist of handles from `BLUESKY_WATCHLIST` (comma-separated; I'll fill it in, so **don't invent handles**).
- Keep only posts that link out (`embed.external.uri` or link facets). Canonicalize the link and attach the engagement (likes, reposts, replies, quotes) to the matching article/cluster. If no article exists for the link yet, create a thin article from the link's title/description with source = Bluesky.

**Type `hf_papers`** (research): the Hugging Face Daily Papers API (verify the current endpoint, e.g. `https://huggingface.co/api/daily_papers`). Use upvotes as engagement, the category is Research, and keep the top 10/day by upvotes. Don't ingest raw arXiv RSS: it's hundreds of papers a day and would flood the feed.

**Type `github_trending`**: scrape `https://github.com/trending?since=daily`, plus `/trending/python` and `/trending/typescript`. Capture repo, description, language, total stars and stars today. Engagement = stars today. The category is Dev Tools & Open Source unless the classifier says AI. Keep the top 10/day.

**Type `google_news`**, a catch-all for world tech news. Use Google News RSS search, e.g. `https://news.google.com/rss/search?q=<query>+when:1d&hl=en-IN&gl=IN&ceid=IN:en`, with queries like `artificial intelligence`, `OpenAI OR Anthropic OR Gemini`, `AI startup funding India`, `Nvidia`, `cybersecurity breach`. Item titles look like "Headline - Publisher", so split them. Links are Google redirect URLs: try to resolve them to the publisher URL. If that fails, keep the link and cluster by title only, and **never** extract full text through Google. Weight 0.6, used mainly for discovery and coverage counting.

**Type `json_api`**, community sources with low weight:
- Lobsters: `https://lobste.rs/hottest.json` (score, comment_count), weight 0.7
- DEV Community: `https://dev.to/api/articles?top=1&per_page=30` (public_reactions_count, comments_count), weight 0.5

**Categories** (a fixed enum): `AI & LLMs`, `Research`, `Big Tech`, `Startups & Funding`, `Dev Tools & Open Source`, `Cloud & AWS`, `Security`, `Gadgets & Hardware`, `India Tech`, `Policy & Regulation`.

### 3.3 Polite fetching rules
- User-Agent: `DailyTeaBot/1.0 (+${SITE_URL}/about)`.
- Conditional GET (ETag / If-Modified-Since) for feeds; store the validators per source.
- 10s timeout, 2 retries with exponential backoff and jitter, at most 2 concurrent requests per domain.
- Respect robots.txt for article-page extraction (cache robots rules for 24h).
- After 5 consecutive failures, auto-disable the source and show it red in admin.
- Every fetch writes a `source_runs` row: status, item count, duration, error.

---

## 4. Data model (Drizzle schema in `packages/core/db`)

Use UUID or bigint ids, `timestamptz` everywhere, and store times in UTC. Convert to IST only in the UI and in schedules.

- **sources**: id, name, type, url, default_category, weight, enabled, fetch_every_minutes, max_items_per_run, etag, last_modified, last_fetched_at, last_status, consecutive_failures, config jsonb
- **source_runs**: id, source_id, started_at, finished_at, status, items_found, items_new, error
- **articles**: id, source_id, url, canonical_url (unique), title, excerpt (≤ 300 chars), author, image_url, published_at, fetched_at, content_text (nullable, **internal only, never served publicly**), content_status (`pending|ok|paywalled|blocked|failed`), content_hash, embedding vector(768) nullable, cluster_id, engagement jsonb (`{hn:{points,comments,id}, bsky:{likes,reposts,replies,quotes}, gh:{starsToday}, hf:{upvotes}, lobsters:{...}, devto:{...}}`), lang
- **clusters**: id, title, representative_article_id, category, tags text[], entities text[], is_promotional bool, is_tech_relevant bool, low_signal bool, first_seen_at, last_updated_at, source_count, source_ids int[], centroid vector(768), hot_score float, hot_display smallint (0–100), hot_components jsonb, why_hot text[], share_score float, share_hook text, llm_scored_at, breaking_alerted_at, content_version int (increments when ≥3 new sources join)
- **summaries**: id, cluster_id, mode (`tldr|simple|why|terms|whatsapp`), content jsonb, model, content_version, created_at, unique(cluster_id, mode, content_version)
- **top_picks**: id, snapshot_at, rank (1–5), cluster_id, share_score, hook
- **shares**: id, cluster_id, nickname, device_id, channel (`whatsapp|copy|bot`), shared_at
- **reactions**: id, cluster_id, device_id, nickname, emoji (`fire|mindblown|eyes|brain`), created_at, unique(cluster_id, device_id, emoji)
- **digests**: id, date (IST date, unique), cluster_ids uuid[], trending_terms text[], whatsapp_text, created_at, posted_via (`manual|bot`), posted_at
- **entity_counts**: entity, hour (timestamptz), cluster_count, primary key(entity, hour)
- **trends**: id, computed_at, entity, count_24h, baseline_daily, rising_score, is_new, sparkline int[]
- **quizzes**: id, week_start (date, unique), questions jsonb, created_at
- **quiz_attempts**: id, quiz_id, device_id, nickname, score, answers jsonb, created_at, unique(quiz_id, device_id)
- **push_subscriptions**: id, endpoint (unique), keys jsonb, prefs jsonb (`{digest:true, breaking:false, categories:[]}`), device_id, created_at, last_success_at, failures
- **llm_usage**: date, feature, provider, model, calls, input_tokens, output_tokens, primary key(date, feature, model)
- **job_runs**: id, job, started_at, finished_at, status, stats jsonb, error
- **rate_limits**: key, window_start, count, primary key(key, window_start)
- **settings**: key (primary key), value jsonb, updated_at. Holds the ranking weights, topic boosts and per-feature LLM caps that admin can edit.

Indexes: an HNSW index (cosine) on `clusters.centroid` and on `articles.embedding`; btree on `clusters(hot_score desc)`, `clusters(last_updated_at)` and `articles(published_at)`; a GIN full-text index on cluster title + article titles for search.

---

## 5. Processing pipeline (`packages/core/pipeline`)

### 5.1 Canonicalize URLs
Lowercase the host, strip `www.`, `m.` and `amp.` subdomains and `/amp` paths, remove `utm_*`, `fbclid`, `gclid`, `ref` and `ncid` params, drop fragments and trailing slashes, and follow at most 3 redirects for known shorteners. Unit-test this heavily.

### 5.2 Extract article text (internal use only)
Fetch the page, respecting robots.txt, and extract readable text with `@mozilla/readability` + `jsdom`. Truncate to about 20k characters. Mark the status as `paywalled` when the text is shorter than 600 characters or paywall markers are found. In that case, summaries use the title and excerpt only and say so. Never extract through Google News, Bluesky or HN pages; use the publisher URL.

### 5.3 Embed
Embed `title + "\n" + excerpt (or first 500 chars of content)`. Batch requests (many texts per call). If embedding fails or the quota is exhausted, leave it null and use lexical clustering (5.4b).

### 5.4 Cluster (dedupe the same story across outlets)
a. **Exact canonical URL match** means the same cluster, always.
b. **Semantic match:** query clusters updated in the last 72h by cosine similarity to the centroid.
   - sim ≥ `CLUSTER_HIGH` (start at 0.86): join that cluster.
   - `CLUSTER_LOW` ≤ sim < `CLUSTER_HIGH` (start at 0.78): join only if a lexical check passes (title-token Jaccard ≥ 0.35 after removing stopwords, or ≥ 2 shared named entities).
   - Otherwise, create a new cluster.
   - Lexical-only mode (no embeddings): Jaccard ≥ 0.5, or (≥ 0.35 and ≥ 2 shared entities).
c. Update the centroid (the mean of member embeddings), `source_count` (**distinct sources**, not articles), `source_ids` and `last_updated_at`. Increment `content_version` when ≥ 3 new sources have joined since the last summary.
d. **Representative article** = the member with the highest source weight and `content_status=ok`, with ties going to the earliest. The cluster title is the representative's title.
e. **Calibrate:** write `scripts/calibrate-clusters.ts`, which prints article pairs with similarity between 0.70 and 0.90 alongside their titles, so I can check the thresholds on real data. My numbers are starting points; tune them.

### 5.5 Classify + extract entities (batched LLM, `LLM_MODEL_FAST`)
Send up to 20 unclassified clusters per call (id, title, excerpt, source names). Get JSON back, validated with zod. Retry once on a parse error; if that fails too, mark the batch for the next run.
```json
[{ "id": "...", "category": "AI & LLMs", "tags": ["model release"], "entities": ["OpenAI", "GPT-5"],
   "is_tech_relevant": true, "is_promotional": false, "low_signal": false }]
```
- Entities use canonical names (e.g. "GPT 5" and "gpt-5" both become "GPT-5"). Also keep a small alias map in code.
- `is_tech_relevant=false` hides the cluster (Google News drift). `is_promotional` or `low_signal` gets a ranking penalty.

### 5.6 Engagement refresh
Every 20 minutes, for clusters younger than 48h, re-pull HN points/comments, Bluesky counts for known post URIs, GitHub stars today and HF upvotes. Store the time series in `hot_components.history` (keep the last 12 points) so momentum can be computed.

---

## 6. Ranking (`packages/core/ranking`)

### 6.1 Hot score
For each cluster:
```
age_h       = hours since max(earliest member published_at, first_seen_at − 6h)
              # an old article resurfacing today (e.g. trending on HN) still counts as fresh;
              # bogus far-past feed dates can't zero the score
coverage    = ln(1 + distinct_source_count)
authority   = mean of the top-3 member source weights            # 0.5–1.5
engagement  = 0.5*ln(1 + hn_points + 2*hn_comments)
            + 0.3*ln(1 + bsky_likes + 3*bsky_reposts + 2*bsky_replies + 2*bsky_quotes)
            + 0.2*ln(1 + gh_stars_today + hf_upvotes*5 + lobsters_score)
momentum    = ln(1 + sources_joined_last_2h)
topic_boost = per-category multiplier from config: AI & LLMs 1.3, Cloud & AWS 1.15, Research 1.1,
              India Tech 1.1, Dev Tools & Open Source 1.1, others 1.0
penalty     = 0.5 if is_promotional or low_signal, else 1.0
group_boost = 1 + min(0.25, 0.05 * unique_reactors)               # friends' reactions (section 11.2)

raw  = W_COVERAGE*coverage + W_ENGAGEMENT*engagement + W_AUTHORITY*authority + W_MOMENTUM*momentum
hot  = raw * topic_boost * penalty * group_boost / (age_h + 2) ^ GRAVITY
```
Defaults: `W_COVERAGE=1.0, W_ENGAGEMENT=0.8, W_AUTHORITY=0.4, W_MOMENTUM=0.5, GRAVITY=1.4`. These are editable in admin and stored in a `settings` table. Store each component in `hot_components`.
`hot_display` = the cluster's percentile rank among clusters from the last 48h × 100. This is the number users see as the "hot meter".

### 6.2 "Why it's hot" chips (max 3, most significant first)
- `Covered by N sources` when N ≥ 3
- `🔥 {points} pts · {comments} comments on HN` when HN is present
- `Buzzing on Bluesky · {reposts} reposts` above a threshold
- `Rising fast · +N sources in 2h` when momentum is high
- `Official · from {lab}` when an AI-lab or company blog is a member
- `{starsToday}★ today on GitHub` / `{upvotes} upvotes on HF Papers`
- `Just in` when age < 1h and coverage ≥ 2
- `Your group likes this` when reactions ≥ 2

Unit-test that more sources means a higher score, that older means lower, and that the chips render correctly.

### 6.3 "Top 5 to share today"
Runs hourly from 08:00 to 23:00 IST.
1. Candidates: the top 30 clusters by `hot_score` from the last 36h that are tech-relevant, not promotional, and not shared in the last 7 days.
2. **LLM share-worthiness scoring** (one batched call, `LLM_MODEL_FAST`). Audience in the prompt: *"a WhatsApp group of Indian CS undergrads (2nd–3rd year) into AI, cloud/AWS, dev tools and startups. They want things that are genuinely new, matter, and spark discussion. Not ads, minor version bumps, listicles, rumor-only or stock-price chatter."* For each candidate, return `{id, novelty 0–10, impact 0–10, talkability 0–10, relevance 0–10, hook, skip_reason|null}`. `hook` is one line of ≤ 14 words: curious but not clickbait, factual, no emojis.
3. `share_score = 0.55 * hot_norm + 0.45 * llm_norm`, where `hot_norm = hot_display / 100` and `llm_norm` = the mean of the four rubric scores / 10.
4. Constraints: max 2 per category; skip if cosine ≥ 0.80 with any cluster shared in the last 3 days; include at least one "learnable" item (Research or Dev Tools) when one scores ≥ 0.5.
5. **Stability:** keep the previous snapshot's items unless a new candidate beats one by ≥ 10%, so the list doesn't churn every hour. Save each run to `top_picks`.
6. Pre-generate the `tldr` and `whatsapp` summaries for the Top 5.

---

## 7. Summaries (the Summarize button)

### 7.1 Modes
| Mode | Output |
|---|---|
| `tldr` | 3 bullets (≤ 20 words each) + a one-line "Bottom line" |
| `simple` | "Explain like I'm new": ≤ 120 words, plain English, one analogy allowed, define jargon inline, no hype |
| `why` | "Why it matters": 3 bullets (for the industry · for developers/students · what to watch next) |
| `terms` | Up to 5 key terms that actually appear in the story, each with a one-line definition |
| `whatsapp` | A 2–3 line share blurb in WhatsApp formatting (used by the share button) |

### 7.2 Rules
- Input: the extracted text of the 1–3 best member articles (deduplicated, about 6k tokens total), plus the titles and outlet names of all members.
- System prompt: use only facts from the provided text; if sources disagree, say so briefly; no speculation; if only a headline and excerpt are available, start with "Based on the headline and excerpt only:".
- Structured JSON output validated with zod, with one retry. Use `LLM_MODEL_SMART`.
- **Cache-first:** look up `(cluster_id, mode, content_version)`. Regenerate only when the cluster's `content_version` has changed.
- **Pre-generate** `tldr` for the top 20 hot clusters and the Top 5. Everything else is generated on demand.
- **Fallback** when the quota is exhausted or the provider fails: an extractive summary (the lead 3 sentences of the extracted text, or the excerpt), labeled "Quick excerpt: AI summary unavailable right now".
- Every AI output in the UI is labeled: **"AI summary · can contain mistakes · read the original"**, with the original link right there.

---

## 8. Website (UI/UX)

### 8.1 Design direction
A "newsroom terminal": dense and scannable, dark-first with a proper light mode. Body text in a clean sans, with monospace accents for scores, counts and timestamps. One strong accent color for "hot" (e.g. an electric orange), used sparingly. Source favicons everywhere. No generic gradient blobs or stock AI imagery. Use skeleton loaders, a sticky category tab bar, and bottom sheets on mobile. Meet WCAG AA contrast, visible focus states and `prefers-reduced-motion`. Desktop keyboard shortcuts: `j/k` to move, `s` to summarize, `w` to share, `/` to search.

### 8.2 Pages
- **`/` Home**
  - Header: logo, "Updated 3 min ago", search, theme toggle.
  - **Top 5 to share today**: horizontal swipe cards on mobile, a grid on desktop. Each card has the rank, headline, hook, source favicons, and a big **Send to WhatsApp** button. Once shared, it shows "Shared by {nickname} · 2h ago".
  - Category tabs (All + each category) · time window (6h / 24h / 7d) · sort (Hot / New / Most covered).
  - A feed of StoryCards with infinite scroll.
- **StoryCard**: favicon stack (up to 4 + "+N"), headline (2-line clamp), outlet · time ago · category chip, up to 3 why-hot chips, the hot meter (0–100), and actions: **Summarize ▾** (mode menu that opens an inline panel or bottom sheet), **WhatsApp**, **Copy**, and reactions.
- **`/story/[id]`**: headline; all covering sources (favicon, outlet, time, link out); why-hot; summary tabs (TL;DR · Simple · Why it matters · Key terms); **Ask about this story** chat (section 11.4); reactions; share; related stories (nearest cluster centroids).
- **`/digest/today`** and **`/digest/[date]`**: that day's digest with a giant **Send to WhatsApp** button, plus a dynamic **OG image** (`next/og`) showing the Top 5 headlines, so the WhatsApp link preview looks good.
- **`/trends`**: the trend radar (section 11.3).
- **`/group`**: group picks (most reacted in 48h) and the history of shared stories.
- **`/quiz`** and **`/quiz/[week]`**: the weekly quiz (section 11.5).
- **`/about`**: the sources list (live health) and a plain-English explanation of ranking.
- **`/admin`**: section 11.7.

### 8.3 Display rules (copyright and trust)
Show the headline, outlet, an excerpt of ≤ 30 words from the feed, the thumbnail if the feed provides one, and AI summaries. **Never render full article text.** Always link prominently to the original.

### 8.4 API route handlers (`apps/web/app/api`)
Validate all input with zod and return a consistent error shape `{error:{code,message}}`.
- `GET /api/feed?category&window&sort&cursor&q`
- `GET /api/story/[id]`
- `POST /api/story/[id]/summary {mode}`: cache-first, rate-limited
- `POST /api/story/[id]/chat`: streamed; if Amplify buffers the response, it should still work without streaming
- `POST /api/story/[id]/react` · `POST /api/story/[id]/shared`
- `GET /api/top5` · `GET /api/trends`
- `GET /api/digest/[date]?format=json|whatsapp` (`[date]` is `YYYY-MM-DD` or `today`, in IST) · `POST /api/digest/[date]/posted` (requires `BOT_TOKEN` or `ADMIN_TOKEN`)
- `GET /api/quiz/current` · `POST /api/quiz/[id]/attempt`
- `POST /api/push/subscribe` · `DELETE /api/push/subscribe`
- `/api/admin/*` (requires `ADMIN_TOKEN`)

**Rate limiting** is Postgres-backed with a fixed window, keyed by device id + IP + route. Defaults: summary 30 per device per day; chat 20 per device per day; react 120 per day.

---

## 9. WhatsApp message formats (`packages/core/whatsapp`)

WhatsApp formatting: `*bold*`, `_italic_`, `~strike~`, ```` ```mono``` ````. Markdown links don't work, so use plain URLs. **WhatsApp previews the first URL in a message**, so put the most important link first.

**Single story** (from the share button):
```
🔥 *{headline}*
{hook}

• {tldr bullet 1}
• {tldr bullet 2}

🔗 {link}
_{N} sources covering this · via DailyTea_
```
`{link}` is the original article by default. With `SHARE_LINK_TARGET=story`, it's our `/story/[id]` page instead, which has an OG image.

**Daily digest:**
```
{SITE_URL}/digest/{date}
☀️ *DailyTea · Top 5 for {Wed, 3 Dec}*

*1. {headline}*
{hook}
{url}

*2. {headline}*
...

📈 Trending: {term1} · {term2} · {term3}
```
Rules: keep the digest ≤ 1,500 characters (shorten hooks if needed), escape characters that would break formatting, and write snapshot tests plus a length test.

---

## 10. Posting to WhatsApp

Context you must respect: the official WhatsApp Business Platform Groups API **requires an Official Business Account and only supports small groups**, so it doesn't fit a friends' group. Don't build it.

### 10.1 One-tap share (default, always on)
- On mobile, use `navigator.share({ text })` when available (WhatsApp appears in the share sheet). Otherwise open `https://wa.me/?text=${encodeURIComponent(text)}`. Always offer **Copy** as well.
- After the share action, show a small prompt: **"Posted it to the group?" [Yes] [Not yet]**. Yes records a `shares` row with the nickname, which excludes that story from future Top 5 picks and shows "Shared by …". (The app can't detect the actual send, so this is honor-based.)

### 10.2 Daily digest reminder (V2, makes manual posting 3 taps)
At `DIGEST_TIME` (default 08:30 IST), the digest job builds the digest and sends a **web push** to subscribers who opted into the digest (me by default): *"Today's Top 5 is ready. Tap to send it to the group."* It deep-links to `/digest/today`, where the big **Send to WhatsApp** button opens WhatsApp with the message pre-filled.

### 10.3 OPTIONAL auto-post bot (`services/wa-bot`, OFF by default)
Build this only in phase 9 and only if I confirm. Put this warning at the top of its README:
> ⚠️ This uses an **unofficial** WhatsApp Web client library. Automating a personal account is against WhatsApp's Terms of Service, and **the number can be banned**. Use a spare number/SIM, never your main one. It posts at most 1–3 messages a day, only to our own group.

- Use a maintained open-source WhatsApp Web library (Baileys; check its current npm package name and API on GitHub). `ENABLE_WA_BOT=false` by default.
- It runs as a long-lived Node process in Docker (`docker compose up -d`) on a small always-on VM (my existing AWS EC2/Lightsail box or an Oracle Cloud free VM). **Not Lambda**, because it needs a persistent session.
- First run prints a QR code in the terminal for WhatsApp → Linked devices. Persist the auth state on a mounted volume.
- `pnpm wa-bot:groups` lists my groups with their JIDs so I can set `WA_GROUP_JID`.
- At `DIGEST_TIME` (node-cron, Asia/Kolkata) it calls `GET {SITE_URL}/api/digest/today?format=whatsapp` with `Authorization: Bearer {BOT_TOKEN}`, waits a random 5–40s, shows "typing…" briefly, sends the text to the group, then calls `POST /api/digest/{date}/posted`. It's **idempotent**: if the digest is already posted, it does nothing.
- Optional breaking-news post (off by default): max 1 a day, only if `hot_display ≥ BREAKING_THRESHOLD` and `source_count ≥ 6`.
- It never reads or replies to messages and has no commands, to keep its footprint minimal.
- A `/health` endpoint. If the session is logged out, send a web push to admin: "WhatsApp bot logged out. Re-scan the QR."

---

## 11. Version 2 features (build all of these)

### 11.1 Daily digest
A job at `DIGEST_TIME` builds the digest from the current Top 5 + the top 3 rising trend terms. It stores the text in `digests`, renders `/digest/[date]` with an OG image, sends push notifications (10.2), and the optional bot posts it (10.3). There's also a digest archive page.

### 11.2 Group features without login
- On first interaction, a small sheet asks: **"What should we call you?"** It generates a `device_id` (UUID) and stores `{device_id, nickname}` in localStorage and a cookie, sent as headers. The server trusts it, since this is a friends' group, but rate-limits it.
- **Reactions:** 🔥 hot · 🤯 mind-blown · 👀 watching · 🧠 learned. Counts show on cards; who reacted shows on the story page.
- **Group picks** on `/group`: the most reacted stories in 48h. Unique reactors feed `group_boost` (6.1).
- Shared history: what was shared, by whom, and when.

### 11.3 Trend radar
- From the classifier's entities, aggregate hourly `entity_counts`.
- `rising_score = (count_24h − baseline_daily_7d) / sqrt(baseline_daily_7d + 1)`. Mark `is_new` if the entity was first seen in the last 7 days. Store a 7-day sparkline.
- `/trends` shows the top 10 rising entities (sparkline, count, "new" badge). Clicking one opens the feed filtered by that entity. The top 3 terms go into the digest.

### 11.4 Ask about this story
A chat panel on `/story/[id]`. Context: the extracted text of the top 3 member articles + the titles of all sources + the cached summaries. System prompt: answer only from the context, say which outlet a fact came from when useful, and say "The articles don't say" when the answer isn't there. Max 6 turns per session and 20 messages per device per day. Stream the responses. Don't store chat history server-side.

### 11.5 Weekly current-affairs quiz
- Sunday 10:00 IST: generate 10 multiple-choice questions from the week's top 20 clusters (by peak hot score + shares). Each has a question, 4 options, a correct index, a one-line explanation, a cluster link, and **the supporting sentence from the source text**. Drop any question the model can't support with a sentence. Validate that exactly one option is correct.
- `/quiz`: one question at a time with instant feedback, then a final score, a leaderboard by nickname (one attempt per device per quiz), and **Share my score** (WhatsApp text: "I got 8/10 on this week's DailyTea quiz 🧠 {link}"). Older quizzes are playable in practice mode, without the leaderboard.

### 11.6 PWA + push notifications
- Web app manifest, icons, and a service worker (use the currently recommended Next.js approach). Offline cache of the last loaded feed. Show an install hint, especially on iOS, where web push only works after "Add to Home Screen".
- Push prefs per device: daily digest (default on), breaking news (default off), categories.
- **Breaking rule:** `hot_display ≥ BREAKING_THRESHOLD` (default 97, i.e. the top 3% of the last 48h) **and** `source_count ≥ 6` **and** not already alerted. Max 2 breaking pushes a day, with quiet hours 23:00–07:30 IST.
- `scripts/gen-vapid.ts` generates the VAPID keys. Remove subscriptions after repeated 404/410 responses.

### 11.7 Admin (`/admin`)
Log in with a form that checks `ADMIN_TOKEN` and sets an httpOnly cookie. Admin can:
- see a sources health table (last fetch, items, error, status) and toggle or re-weight sources;
- adjust the ranking weight sliders, with a live preview of the top 10 under the new weights, and save;
- see LLM usage today versus the caps, per feature;
- see the job run log (last 50), with buttons to **Run ingest now**, **Rebuild Top 5**, **Rebuild digest** and **Regenerate quiz**;
- see the WhatsApp bot status (if enabled);
- purge reactions or shares by nickname.

---

## 12. Cost and quota guardrails

- **LLM caps:** `LLM_DAILY_CALL_CAP` (default 800) and per-feature caps stored in `llm_usage`. Classification is batched 20 clusters per call. Share scoring is 1 call an hour. Summaries are cache-first. Chat is rate-limited. The quiz runs once a week.
- **The Gemini free tier is the default.** Its limits are per project and can change, so read the current ones in Google AI Studio and set the caps below them. Note that free-tier inputs may be used by Google to improve its products, which is acceptable here because everything is public news.
- On 429 or 5xx: exponential backoff with jitter (max 3 tries), then **degrade gracefully** (fallbacks in 5.3, 5.5 and 7.2). A job must never crash because of the LLM.
- **Ingestion:** SQS-triggered Lambdas get reserved concurrency 2–5. Between 00:00 and 07:00 IST, fetch every 60 min instead of 20.
- **AWS:** an AWS Budgets alert at $5/month (in the SAM template if possible, otherwise as a documented step); CloudWatch log retention of 14 days; explicit memory and timeouts on every function.
- **DB size:** null out `content_text` after 14 days. Delete clusters older than 60 days unless they were shared or in a digest.

---

## 13. AWS deployment

### 13.1 Jobs stack (SAM, `services/jobs/template.yaml`)
All schedules use EventBridge Scheduler (`ScheduleV2`) with `ScheduleExpressionTimezone: Asia/Kolkata`.

| Function | Trigger | Does |
|---|---|---|
| `ingestDispatch` | every 20 min (every 60 min, 00:00–07:00) | enqueue sources that are due onto `IngestQueue` |
| `ingestWorker` | `IngestQueue` | fetch one source → upsert articles → enqueue new ids onto `ProcessQueue` |
| `processWorker` | `ProcessQueue` (batch 10) | canonicalize → extract → embed → cluster |
| `classify` | every 20 min | batch-classify unclassified clusters + entities |
| `engagementRefresh` | every 20 min | HN / Bluesky / GitHub / HF counts for clusters < 48h old |
| `rank` | every 15 min | hot scores, why-hot, breaking push |
| `sharePicker` | hourly, 08:00–23:00 | Top 5 + pre-generated summaries |
| `digest` | daily at `DIGEST_TIME` | build digest + push |
| `trends` | hourly | entity counts + rising scores |
| `quiz` | Sunday 10:00 | weekly quiz |
| `cleanup` | daily 03:00 | pruning (section 12) |

Add DLQs for both queues, and a CloudWatch alarm (→ SNS email to me) when any function errors more than 5 times in an hour. Lambdas run outside a VPC (so they keep internet access) and use the DB's **pooled** connection string (for Neon, use its serverless driver).

### 13.2 Web on Amplify
- Monorepo app root `apps/web`, with an `amplify.yml` that installs with pnpm and builds the workspace.
- **Gotcha to verify in current Amplify docs:** env vars set in the Amplify console may not be visible to server-side Next.js code at runtime. If so, write the required ones into `apps/web/.env.production` during the build step.
- Document how to add a custom domain (optional).

### 13.3 Secrets
Store them in SSM Parameter Store under `/techpulse/prod/<NAME>`. Lambdas read them once per cold start and cache them in memory. Amplify gets them as environment variables (see the gotcha above).

### 13.4 Commands
`pnpm deploy:jobs` (sam build + deploy with a samconfig.toml), `pnpm deploy:web` (push to the Amplify-connected branch), `pnpm logs:<fn>`.

---

## 14. Testing

- **Unit (Vitest):** URL canonicalization, the hot score (monotonic in sources, decays with age, penalties apply), why-hot chips, clustering on fixtures (the same story from 3 outlets ends up in one cluster; 2 different stories that share a company name don't), share-picker constraints (no repeats, category diversity, stability rule), WhatsApp formatters (snapshots + length), LLM JSON parsing (valid, invalid → retry → fallback), the rate limiter and IST time helpers.
- **Integration:** `pnpm ingest:once` runs every source against a local DB, then prints a report: items per source, failures, the 10 biggest clusters with their member outlets, and the top 10 hot stories with why-hot chips.
- **`pnpm sources:check`:** checks every source and prints OK/FAIL with item counts.
- **E2E (Playwright, LLM mocked):** the home page loads; tabs filter; Summarize shows content; Share builds the correct `wa.me` URL; the digest page renders; the quiz flow completes.

---

## 15. Build phases and acceptance criteria

| # | Phase | Done when |
|---|---|---|
| 1 | **Foundation:** monorepo, docker Postgres + pgvector, Drizzle schema + migrations, env loading with zod validation, logger, CLAUDE.md, README skeleton | `pnpm dev` runs; `pnpm db:migrate` works on a fresh DB; typecheck and lint are clean |
| 2 | **Sources & ingestion (local):** all fetchers, polite fetching, `source_runs`, `sources:check`, `ingest:once` | ≥ 80% of sources return items; ≥ 300 articles stored after one run |
| 3 | **Pipeline:** the `LLMProvider` interface + Gemini adapter (embeddings + JSON generation, usage tracking, caps, backoff), then canonicalize, extract, embed, cluster, classify + `calibrate-clusters` | the 10 biggest clusters printed look right (one story each, multiple outlets); thresholds tuned and noted in CLAUDE.md |
| 4 | **Ranking:** hot score, why-hot, engagement refresh | the top 10 printed list looks sensible; ranking tests pass |
| 5 | **Web feed:** home, tabs, filters, search, StoryCard, story page, about page, design system, dark/light | mobile Lighthouse ≥ 90 for performance and accessibility on `/` |
| 6 | **Summaries, Top 5 and sharing:** Bedrock + OpenAI adapters (switchable with `LLM_PROVIDER`), all summary modes, caching, fallback, share picker, WhatsApp share, "Posted it?" flow, nicknames | from opening the site to WhatsApp opening with a formatted message in ≤ 3 taps |
| 7 | **AWS deploy:** SAM jobs stack with schedules, queues, DLQs, alarms, SSM; Amplify web | production updates by itself for 24h with zero failed jobs; budget alert exists |
| 8 | **V2:** digest + OG image + push reminder, reactions and group picks, trend radar, Ask, weekly quiz, PWA + push, admin | each feature demoed on production |
| 9 | **Optional WhatsApp bot:** only after I confirm | posts the digest once to a test group, idempotently |
| 10 | **Hardening & docs:** error and empty states everywhere, README (setup, env, deploy, costs, how ranking works), screenshots in `docs/` | a fresh clone can be set up by following the README alone |

At the end of each phase, give me a short summary: what works, what you verified and how, open issues, and anything you need from me.

---

## 16. What I'll provide (ask when you reach the phase that needs it; don't block earlier phases)

- `GEMINI_API_KEY` from Google AI Studio
- `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD` (an app password from Bluesky settings) and `BLUESKY_WATCHLIST`
- `DATABASE_URL`: the Neon (or Supabase) **pooled** connection string with pgvector enabled
- AWS credentials configured locally for SAM (`aws configure` or SSO), region `ap-south-1`
- `SITE_URL` after the first Amplify deploy
- (optional, phase 9) a spare WhatsApp number and a VM for the bot

Generate these yourself: `ADMIN_TOKEN`, `BOT_TOKEN` (random 32+ chars) and the VAPID keys (`pnpm gen:vapid`).

### `.env.example`
```
# Database
DATABASE_URL=

# LLM
LLM_PROVIDER=gemini            # gemini | bedrock | openai
GEMINI_API_KEY=
LLM_MODEL_FAST=                # current cheapest Gemini Flash-Lite-class model id
LLM_MODEL_SMART=               # current Gemini Flash-class model id
EMBEDDING_MODEL=               # current Gemini embedding model id
EMBEDDING_DIM=768
BEDROCK_MODEL_ID=              # only if LLM_PROVIDER=bedrock
OPENAI_API_KEY=                # only if LLM_PROVIDER=openai
LLM_DAILY_CALL_CAP=800

# Sources
BLUESKY_HANDLE=
BLUESKY_APP_PASSWORD=
BLUESKY_WATCHLIST=             # comma-separated handles

# App
SITE_URL=
TIMEZONE=Asia/Kolkata
DIGEST_TIME=08:30
BREAKING_THRESHOLD=97          # percentile of hot_display
SHARE_LINK_TARGET=original     # original | story
CLUSTER_HIGH=0.86
CLUSTER_LOW=0.78
ADMIN_TOKEN=
BOT_TOKEN=

# Push
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:you@example.com

# AWS
AWS_REGION=ap-south-1

# Optional WhatsApp bot
ENABLE_WA_BOT=false
WA_GROUP_JID=
```

---

## 17. Final deliverables

1. A working production site on Amplify, plus the jobs stack on AWS, updating itself.
2. A repo with `README.md`, `CLAUDE.md`, `PLAN.md`, a passing test suite and a clean typecheck/lint.
3. `docs/` with screenshots (home, story, digest, trends, quiz, admin) and a one-page architecture diagram (Mermaid).
4. A short "Operating DailyTea" section in the README: adding a source, tuning ranking, checking costs and quotas, switching the LLM provider, and what to do when a source breaks.
