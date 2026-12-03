# TechPulse — build plan

Source of truth for requirements: [SPEC.md](SPEC.md). This file breaks the spec's phases (§15) into
tasks, fixes the folder tree, and records every assumption made instead of asking.

Status legend: `[ ]` todo · `[x]` done · `[~]` built but not yet verified live (needs a key/credential)

---

## Phase 1 — Foundation

- [x] pnpm workspace (`apps/*`, `packages/*`, `services/*`), root scripts, `tsconfig.base.json` (strict)
- [x] ESLint 9 flat config (typescript-eslint) + Prettier; `pnpm lint`, `pnpm typecheck`, `pnpm format`
- [x] `docker-compose.yml` with `pgvector/pgvector:pg18` (Postgres 18, port 5433), healthcheck, named volume, `techpulse_test` DB
- [x] `packages/core/env.ts`: zod-validated env, lazy, context-aware (DB required, LLM keys optional)
- [x] `packages/core/util/logger.ts` (pino JSON; pretty stream for scripts)
- [x] Drizzle schema for every table in SPEC §4 + indexes (HNSW cosine, btree, GIN tsvector)
- [x] Migrations: custom `0000` enabling `vector`, generated schema migration, `pnpm db:migrate` (search uses a generated `tsvector`, so no `pg_trgm`)
- [x] DB client: `pg` Pool locally, Neon serverless Pool when the URL is a Neon host
- [x] `apps/web` Next.js skeleton that boots (`pnpm dev`)
- [x] Vitest wired in `packages/core`; one smoke test
- [x] `CLAUDE.md`, README skeleton, `.env.example`, `.gitignore`
- [x] Verify: fresh DB → `pnpm db:migrate` OK; `pnpm dev` serves; typecheck + lint + test clean → commit

## Phase 2 — Sources & ingestion (local)

- [x] `util/http.ts`: UA, 10 s timeout, 2 retries (exp backoff + jitter, honours `Retry-After`), ≤2 concurrent/host, body size cap, conditional GET
- [x] `util/robots.ts`: RFC 9309 semantics (4xx → allow, 5xx/unreachable → disallow), 24 h cache
- [x] `sources/sources.config.ts` (all sources as data) + `seed` (insert-missing; `--sync` updates url/type/config only)
- [x] Fetchers: `rss`, `scrape_list` (Anthropic, Meta AI), `hn` (Algolia + Firebase fallback), `bluesky`, `hf_papers`, `github_trending`, `google_news`, `json_api` (Lobsters, DEV)
- [x] `pipeline/canonicalize.ts` (pure) + shortener resolution (≤3 redirects) — heavy unit tests
- [x] `jobs/ingest.ts`: due-source selection (60 min cadence 00:00–07:00 IST), per-source run → `source_runs`, conditional-GET validators, upsert by `canonical_url` with aggregator→publisher precedence and engagement merge, 5 failures → auto-disable, per-source daily caps (AWS What's New ≤8/day, HF/GitHub top 10/day)
- [x] `scripts/sources-check.ts` (OK/FAIL/SKIP + item counts), `scripts/ingest-once.ts`
- [x] Unit tests (listing/Trending/Google News/Bluesky parsers, date helpers, semaphore, `prepareItems`, config sanity) + DB integration tests (`pnpm test:int`: upsert precedence, engagement merge, daily caps, auto-disable)
- [x] Verify live: ≥80 % sources return items, ≥300 articles stored → commit (2026-12-03: 35/36 sources, 641 articles, 0 failures; a second run got 13× `304 Not Modified`)

## Phase 3 — Pipeline + LLM layer

- [x] `llm/types.ts`: provider-neutral `LLMProvider` (generate + optional stream) and `EmbeddingProvider`, typed `ProviderError` kinds
- [x] `llm/gemini.ts` (`@google/genai`: JSON-schema output, thinking levels, timeouts, one Content per embedded text, quota ids + `RetryInfo` parsed from 429s): verified live 2026-12-03 (generation, embeddings, classification). `llm/mock.ts`: deterministic provider + hashed bag-of-words embeddings for tests/e2e/keyless runs
- [x] `llm/client.ts`: provider selection, daily + per-feature caps (`llm_usage`, `settings.llm_caps`), ≤3 tries with backoff on 429/5xx (or the provider's retry delay), per-model cooldowns after quota/rate-limit errors, embedding pacing to the per-minute quota, JSON → zod → one corrective retry, `LLMUnavailableError` for fallbacks; `settings/` (admin overrides merged over defaults, 60 s cache)
- [x] `pipeline/extract.ts` (Readability + jsdom, robots, paywall markers + JSON-LD, 20 k cap, never via Google/Bluesky/HN)
- [x] `pipeline/embed.ts` (batched; null on failure)
- [x] `pipeline/lexical.ts` (stopwords incl. months/years/boilerplate, amount normalization, Porter stems, Jaccard, curated entity alias + affiliation maps)
- [x] `pipeline/cluster.ts` (semantic/lexical rules + shared-token and entity-conflict guards, advisory lock, centroid/source_count/content_version/representative)
- [x] `pipeline/classify.ts` (20/call, zod, retry once, defer batch on failure, entity canonicalization)
- [x] `jobs/process.ts` (extract → embed → cluster), `pnpm job <name>`, `scripts/calibrate-clusters.ts` (+ local `--recluster`); unit tests (lexical, rules, extraction, JSON) + DB integration tests (client caps/retries/cooldowns, settings, clustering, classification, process)
- [x] Verify live: lexical clustering tuned on 689 live articles; semantic clustering calibrated on 730 live articles with `gemini-embedding-2` (0.92 / 0.86, assumptions 46–50) and all 548 clusters classified live (see CLAUDE.md "Tuned thresholds") → commit

## Phase 4 — Ranking

- [x] `ranking/hot.ts` (SPEC §6.1 shape, tuned on live data — assumption 37; weights in `settings.ranking_weights`), `ranking/why-hot.ts` (§6.2, ordered by contribution), percentile `hot_display`
- [x] `jobs/engagement.ts` (HN via batched Algolia lookups, Bluesky `getPosts`, HF Papers; GitHub stars come from the hourly Trending ingest; `hot_components.history` ≤12 points)
- [x] `jobs/rank.ts`: merge pass → rank → breaking claim (quiet hours, ≤2/IST day, ≤12 h old, at-most-once) → `onBreaking` hook (push sending lands in Phase 8)
- [x] Duplicate-cluster merge pass before ranking (`pipeline/merge.ts`): join rules both ways from each cluster's headline article, LLM entities as subjects (assumption 42); re-points articles, reactions, shares, Top-5 history and digests; `cluster_merges` keeps old story ids resolvable
- [x] Unit tests (monotonic in sources, decays with age, penalties, boosts, chips + order, breaking rule, merge rules) + DB integration tests (rank job, breaking claims, merges, engagement refresh); `pnpm report:hot`
- [x] Verify live: printed top 10 is sensible → commit (2026-12-03: 660 clusters ranked; top 10 led by the 6-outlet Huang hearing and Huang China-chips stories, then big HN threads; keyless runs classify every HN item as Dev Tools, so two off-topic HN threads still rank until Gemini classification is on)

## Phase 5 — Web feed

- [x] "Newsroom terminal" theme on Tailwind v4 tokens (dark-first, light mode via `next-themes`, electric-orange accent with darker text variants for AA contrast), Geist + Geist Mono. Components are hand-rolled; Phase 6's nickname sheet and share prompt didn't need shadcn/ui either (assumption 71)
- [x] Core read models (`feed/`): feed query (category / window / sort / keyset cursor / `q` / entity), story detail (coverage, discussion, entities, related by centroid kNN), Top 5 (hot fallback until the Phase 6 picker), feed meta, favicon proxy
- [x] `/` (header with "Updated …" and search, Top 5 strip, sticky category tabs, window + sort, infinite feed), StoryCard, `/story/[id]` (OpenGraph/Twitter metadata, 308 for merged ids, real 404s), `/about` (how it works, live ranking weights, source health, publisher policy)
- [x] Skeletons, empty + error states, keyboard shortcuts (`j`/`k`, `/`; `s`/`w` arrive with summaries and sharing in Phase 6), reduced motion, AA contrast in both themes
- [x] API: `GET /api/feed`, `GET /api/story/[id]`, `GET /api/top5`, `GET /api/favicon`; every error is `{error:{code,message}}`; security headers on every response
- [x] Playwright e2e (`pnpm test:e2e`: production build on a seeded test DB, LLM mocked, mobile + desktop): home loads, tabs filter, window + sort, search, story page, 404, keyboard
- [x] Verify: mobile Lighthouse ≥90 perf + a11y on `/` → commit (2026-12-03, Lighthouse 13.7, simulated mobile throttling, local `next start` on the live-ingested DB: `/` 98 performance / 100 accessibility / 96 best practices / 100 SEO; `/story/<id>` 96 / 100 / 100 / 100)

## Phase 6 — Summaries, Top 5, sharing

- [~] `llm/bedrock.ts` (Converse), `llm/openai.ts` (Responses API); `LLM_PROVIDER` switch. Built and unit-tested against fake SDK clients; a live check needs AWS or OpenAI credentials (assumption 72)
- [x] Summaries: modes tldr/simple/why/terms/whatsapp, prompts, zod, cache-first by `(cluster, mode, content_version)`, extractive fallback, pre-generation; smart model with the fast one as backup (assumptions 62–64); `POST /api/story/[id]/summary`
- [x] Share picker (§6.3): candidates, batched LLM rubric, `share_score`, constraints, stability, `top_picks` (`pnpm job share-picker`; assumptions 65–67). The strip is now "Picked for the group"
- [x] `whatsapp/` formatters (story, digest ≤1500 chars, escaping) + snapshot/length tests; wa.me + `navigator.share`
- [x] Nickname sheet (device_id), "Posted it to the group?" flow → `shares` (`POST /api/story/[id]/shared`; cards show "Shared by {nickname} · 2h ago"); `s` / `w` shortcuts
- [x] Postgres fixed-window rate limiter; summary/react/chat limits (the react and chat routes arrive in Phase 8)
- [x] E2E (phone + desktop): one tap sends the exact message (share sheet on phones, wa.me on desktop), Yes → nickname → "Shared by", Not yet, Summarize tabs (cached TL;DR, a mode generated on demand), the story page's summary, Copy, `s` / `w`, no sideways pan on phones
- [x] Verify: open site → WhatsApp with formatted message in ≤3 taps → commit (2026-12-03, dev server on the live DB with Gemini. Phone (Pixel 7 emulation): tap 1 "Send to WhatsApp" opens the share sheet with the 520-character message, tap 2 picks WhatsApp. Desktop: click 1 opens wa.me with the same text. Live picker: 30 candidates scored in one call; 26 summaries pre-generated on the fast model while `gemini-3.8-flash` answered 503s; all five modes generated live)

## Phase 7 — AWS deploy (needs your go-ahead + Neon URL)

- [ ] `services/jobs`: thin handlers, esbuild bundling, SSM secrets loader (cached per cold start)
- [ ] `template.yaml`: 11 functions, ScheduleV2 (Asia/Kolkata), IngestQueue/ProcessQueue + DLQs, reserved concurrency, 14-day log retention, error alarm → SNS email, AWS Budgets $5
- [ ] `samconfig.toml`, `pnpm deploy:jobs`, `pnpm logs:<fn>`
- [ ] `amplify.yml` (pnpm monorepo, `apps/web` app root, `.env.production` write-out), `pnpm deploy:web`
- [ ] Verify: 24 h of self-updating with zero failed jobs; budget alert exists → commit

## Phase 8 — V2

- [ ] Digest job + `/digest/today`, `/digest/[date]`, archive, OG image (`next/og`), push reminder
- [ ] Reactions + group picks (`/group`) + share history; `group_boost`
- [ ] Trend radar (entity_counts, trends, `/trends`, entity-filtered feed)
- [ ] Ask about this story (streamed, non-stream fallback, 6 turns/session, 20/day)
- [ ] Weekly quiz (generation with supporting sentences + validation, `/quiz`, leaderboard, practice mode, share score)
- [ ] PWA (manifest, icons, service worker, offline feed cache, iOS install hint) + push prefs + breaking rule
- [ ] Admin (`/admin`: token login → httpOnly cookie; sources health/toggle/weights; ranking sliders + live preview; LLM usage vs caps; job log + run buttons; bot status; purge by nickname)
- [ ] Verify each on production → commit

## Phase 9 — Optional WhatsApp bot (only after you confirm)

- [ ] `services/wa-bot` (Baileys, Docker, QR login, persisted auth, `wa-bot:groups`, node-cron digest post, idempotent, `/health`, logout push)

## Phase 10 — Hardening & docs

- [ ] Error/empty states sweep, README (setup, env, deploy, costs, ranking, "Operating TechPulse"), `docs/` screenshots + Mermaid architecture

---

## Final folder tree

```
techpulse/
├─ apps/web/                         Next.js App Router site + API route handlers (thin)
│  ├─ app/                           pages: /, story/[id], digest/{today,[date]}, trends, group, quiz, about, admin
│  │  └─ api/                        feed, story/[id]/{summary,chat,react,shared}, top5, trends, digest, quiz, push, admin/*
│  ├─ components/                    StoryCard, Top5, SummaryPanel, ShareButton, NicknameSheet, ui/ (shadcn)
│  ├─ lib/                           api client, device identity, share helpers, query keys
│  ├─ e2e/                           Playwright tests (seeded test DB, LLM mocked)
│  └─ public/                        icons, service worker
├─ packages/core/                    all domain logic (framework-free TypeScript, consumed as source)
│  ├─ db/                            schema.ts, client.ts, migrate.ts, migrations/
│  ├─ sources/                       sources.config.ts, fetchers/*, seed.ts
│  ├─ pipeline/                      canonicalize, extract, embed, lexical, cluster, classify
│  ├─ ranking/                       hot, why-hot, percentile, share-picker, trends
│  ├─ llm/                           types, client (caps/backoff/usage), gemini, bedrock, openai, mock, prompts/, schemas
│  ├─ whatsapp/                      formatters, share links
│  ├─ summaries/                     summary service (cache-first, fallback)
│  ├─ feed/                          feed + story read models, search, related
│  ├─ group/                         reactions, shares, rate limits for them
│  ├─ digest/  quiz/  push/  admin/  feature services used by web + jobs
│  ├─ jobs/                          job runners (ingest, process, classify, engagement, rank, share-picker, digest, trends, quiz, cleanup)
│  ├─ util/                          http, robots, rate-limit, logger, time (IST), errors
│  └─ env.ts
├─ services/jobs/                    SAM app: thin Lambda handlers + template.yaml + esbuild build script
├─ services/wa-bot/                  OPTIONAL Baileys bot (Docker), off by default
├─ scripts/                          ingest-once, sources-check, seed, gen-vapid, calibrate-clusters, gen-tokens
├─ docs/                             screenshots, architecture.md (Mermaid)
├─ docker-compose.yml
└─ CLAUDE.md  PLAN.md  README.md  SPEC.md  .env.example
```

---

## Assumptions (decided instead of asking)

### Toolchain (checked against npm on 2026-12-03)

1. **TypeScript 6.0.x, not 7.x.** TS 7 (native port) is `latest`, but `typescript-eslint` and `eslint-config-next` peer-require `typescript <6.1`.
2. **ESLint 9.39.x, not 10.** `eslint-plugin-react`, `-import` and `-jsx-a11y` (pulled in by `eslint-config-next`) only support ESLint ≤9.
3. **Drizzle ORM 0.45 (stable) + drizzle-kit 0.31**, not the 1.0 release candidate.
4. **pnpm 12**, pinned via `packageManager`; installed with `npm i -g pnpm` (Node lives in Program Files, so corepack shims would need admin).
5. `packages/core` ships TypeScript source (no build step); Next.js uses `transpilePackages`, Lambdas are bundled by esbuild, scripts run with `tsx`.
6. The spec's `packages/core/{db,sources,pipeline,ranking,llm,whatsapp,util}` are kept exactly; extra domain folders (`feed`, `summaries`, `group`, `digest`, `quiz`, `push`, `admin`, `jobs`) hold logic that both the web app and Lambdas call, so handlers stay thin.
7. **Next.js 15.5, not 16.** Classic Amplify Hosting supports SSR only up to Next 15 (and has no response streaming, so chat gets a buffered fallback).

### Data model

8. `sources.id` is an integer identity (so `clusters.source_ids int[]` works as specced); the config's string `id` is stored as `sources.slug` (unique).
9. `clusters.id` is UUID (because `digests.cluster_ids uuid[]`); other tables use bigint identity ids.
10. Extra columns beyond §4, each needed by a spec rule: `clusters.version_source_count` (to know when ≥3 new sources joined), `clusters.classified_at` + `classify_attempts` (to find unclassified clusters and defer failed batches), `clusters.search_text` + generated `search_tsv` (GIN full-text over cluster title, member titles and entities), `clusters.peak_hot_score` (the quiz picks the week's top clusters by peak hot score), `articles.outlet` + `outlet_domain` (who actually published it), HN item ids and Bluesky post URIs inside `engagement` (the engagement refresh needs them), `sources.disabled_reason`.
11. A source's "join time" for momentum is `least(fetched_at, published_at)`, so a first backfill run doesn't make every cluster look like it's rising.
12. **"Distinct sources" means distinct outlet domains.** `source_count` counts distinct `articles.outlet_domain`, so TechCrunch + TechCrunch AI are one outlet, while each publisher arriving via Google News counts separately (Google News items carry the publisher from `<source url>`).
13. **Aggregators add engagement, not coverage.** HN, Bluesky and Lobsters (`config.aggregator`) link to other people's articles. When a publisher article arrives for a link first seen on an aggregator, it is the same row: the publisher's metadata and source win, engagement is merged per platform key, and existing fields are kept when the publisher item lacks them. DEV posts are first-party articles, not aggregator links.
14. Items without a publish date (GitHub Trending repos) get `published_at` = the time first seen, so ranking never handles nulls.

### Sources

15. Weights not given in the spec: HN 0.9, Bluesky 0.6, Lobsters 0.7, DEV 0.5, HF Papers 1.0, GitHub Trending 0.9.
16. Default `fetchEveryMinutes`: 20 for news feeds and HN; 60 for lab blogs, scrape_list, HF Papers and GitHub Trending; 30 for Google News. The dispatcher forces ≥60 between 00:00 and 07:00 IST.
17. `maxItemsPerRun` keeps the feed's own order (newest-first for RSS, relevance for Google News) and is applied before DB dedupe, so older items beyond the cap are skipped on purpose.
18. Bluesky, when credentials are missing, reports `SKIP` (not a failure, never auto-disabled).
19. Google News redirect links are resolved only by decoding the link payload locally (no calls to Google's internal endpoints). Modern ids are opaque, so those items keep the Google link, cluster by title only, and are never text-extracted.
20. **robots.txt applies to crawled pages**: scrape_list pages, GitHub Trending and article extraction. It follows RFC 9309 (4xx → allowed, 5xx/unreachable → disallowed) and is cached 24 h per process. Feeds and JSON APIs are fetched as feed-reader traffic: Google News' robots.txt disallows `/rss/search` for `*`, but that RSS exists for readers and the spec mandates it. We always send the honest `TechPulseBot/1.0 (+SITE_URL/about)` User-Agent.
21. **GitHub Trending pages carry no `?since=daily`.** GitHub's robots.txt disallows `/*?since=*`, and `/trending` already defaults to daily.
22. **VentureBeat AI is seeded disabled.** Its feed answers 429 to our honest User-Agent (2026-12-03), and we don't spoof User-Agents. It can be re-enabled from /admin.
23. Meta AI's blog server-renders about 10 posts, and the newest was months old on 2026-12-03, so it is usually `EMPTY`. It stays enabled (hourly, cheap) to catch new posts.

### LLM

24. Without an LLM key the app still works: lexical clustering, source default category, heuristic entities, extractive summaries, share picker on hot score only. Every AI feature degrades rather than fails.
25. Zod 4's built-in `z.toJSONSchema` produces the JSON schema sent to providers; responses are still zod-validated.

### Infra

26. Lambdas are bundled by our own esbuild script (pnpm `workspace:` deps break SAM's npm-based esbuild builder); `sam deploy` ships the bundles.
27. Local Postgres 18 (`pgvector/pgvector:pg18`, pgvector 0.8.7) on port 5433; create the production Neon project on the same major version. Production uses the pooled URL; migrations use `DATABASE_URL_UNPOOLED`.
28. Secrets: `.env.local` at the repo root for every package (Next loads it with `process.loadEnvFile` in `next.config.ts`, because `@next/env` only reads `apps/web`); SSM `/techpulse/prod/*` in AWS.
29. DB integration tests (`*.int.test.ts`) run only against a local `TEST_DATABASE_URL` that differs from `DATABASE_URL`, because they truncate tables.

### Pipeline (Phase 3)

30. **Two guards on every lexical clustering decision**, calibrated on live data (SPEC §5.4 says the numbers are starting points): a Jaccard match needs ≥ 2 shared title tokens, and headlines naming different known entities with none in common never match lexically. People and products count as their company ("Jensen Huang" ~ Nvidia, "ChatGPT" ~ OpenAI). A semantic match ≥ `CLUSTER_HIGH` is never vetoed.
31. **Title tokens** drop English stopwords plus template words that recur across unrelated headlines: months, years, quarters, "Ask/Show HN", press-release boilerplate ("Announcing … (Preview)"), wire-service credits and currency codes. Amounts are normalized ("$1.5B" = "USD 1.5 bn" = "1.5 billion"), and words are Porter-stemmed (`stemmer` package) so tenses match. News verbs (launch, unveil, roll out) are kept.
32. When two clusters match an article equally well, it joins the one more outlets already cover.
33. Extraction status: HTTP 402 → `paywalled`; 401/403/405/406/429/451 → `blocked` (bot filtering, never retried around); under 140 readable chars → `failed` (page chrome, not a teaser); under 600 chars, paywall markers or `isAccessibleForFree:false` → `paywalled`.
34. Outlets with several domains count once: `m.economictimes.com` is the Economic Times (Google News names it as the publisher of some items).
35. Embedding text for `gemini-embedding-2` is prefixed `task: clustering | query: ` (the model has no `taskType`).
36. Tests never call real LLM APIs: both Vitest configs force `LLM_PROVIDER=mock` and `EMBEDDING_PROVIDER=mock` and blank the API keys.

### Ranking (Phase 4)

37. **The hot score keeps SPEC §6.1's shape, but its terms and defaults are tuned on live data.** With the spec formula, 657 live clusters ranked fresh single-source posts first (#1 was a 15-point HN post). Every lone article had a raw floor of about 1.1 (`ln 2` coverage plus authority), and `GRAVITY` 1.4 on log-scaled signals let "newest" beat "covered by 7 outlets". Changing weights alone could not remove the floor. Now every term measures evidence beyond the article itself, the way HN's `points − 1` does:
    - coverage is `ln(outlets)`, so one outlet gives 0;
    - authority is centred on a neutral source: the score adds `W_AUTHORITY·(authority − 1)`;
    - momentum leaves out the outlet that broke the story;
    - `raw` is floored at 0, so a lone article with no engagement scores 0.

    Defaults are `W_COVERAGE` 1.2, `W_ENGAGEMENT` 0.4, `W_AUTHORITY` 0.4, `W_MOMENTUM` 0.5, `GRAVITY` 0.8 (the spec's were 1.0 / 0.8 / 0.4 / 0.5 / 1.4). They are stored in `settings.ranking_weights` and become editable with the admin sliders in Phase 8. A 7-outlet story now stays above a fresh single-outlet post for about 20 h.

38. **`hot_display` is the percentile among displayed clusters with a positive score:** tech-relevant, first seen < 48 h ago, ties ranked low. Every other cluster shows 0. With assumption 37 most single posts score 0, and counting them would inflate every percentile. `BREAKING_THRESHOLD` 97 therefore means the top 3 % of stories that have any signal. Clusters older than 48 h get `hot_display = 0`. Clusters older than the 72 h rank window keep their last `hot_score`.
39. **Why-hot chip thresholds:**
    - coverage ≥ 3 outlets;
    - HN whenever a thread exists;
    - Bluesky ≥ 10 reposts;
    - rising ≥ 3 more outlets in 2 h;
    - GitHub ≥ 20 stars today;
    - HF Papers ≥ 10 upvotes;
    - "Just in" under 1 h with ≥ 2 outlets;
    - group ≥ 2 people.

    "Most significant first" means each signal's share of the hot score under the current weights, with two exceptions: "Your group likes this" always comes first and "Just in" always comes last. The "Official · from {lab}" chip names `config.org` of the highest-weight official member ("from Google DeepMind").

40. **The engagement refresh covers clusters first seen < 48 h ago and only services whose source type is enabled:**
    - HN: Algolia `tags=story,(story_1,…)` with 50 ids per call, falling back to Firebase item lookups.
    - Bluesky: `getPosts` for known post URIs, 25 per call. It needs credentials, and counts are never lowered.
    - HF Papers: the daily-papers API for the last 3 UTC dates.

    GitHub "stars today" is not refreshed by this job, because Trending is a crawled page. The hourly Trending ingest updates it instead (an engagement merge on the existing row). Each run appends one point to `hot_components.history` (sources, HN, Bluesky, stars, upvotes), keeping the last 12.

41. **Breaking alerts add guards to the spec rule:**
    - the story is ≤ 12 h old, so an older story that crosses the threshold after a quiet night isn't "breaking";
    - at most one alert per rank run;
    - claims are at-most-once: an advisory lock, a 72 h lookback of earlier alerts, and `breaking_alerted_at is null` in the update.

    Quiet hours (23:00–07:30 IST) and the limit of 2 per IST day follow SPEC §11.6. If the notifier fails, the claim stands: a missed push is better than a duplicate. Push delivery is wired to the `onBreaking` hook in Phase 8.

42. **The merge pass is conservative**, because it merges whole clusters single-linkage. Two clusters merge only if the join rules hold in **both** directions, each judged the way an incoming article is: one cluster's headline article (its representative) against the other cluster's centroid and closest member, and its headline against the other's titles.
    - The one-way check folded "Huang to appear on Capitol Hill" into the GTC keynote cluster through one CNBC member.
    - Centroid against centroid merged three separate data breaches on live data: averaging strips what makes each story distinct.
    - A match that leans on wording (the semantic band or lexical rules) also treats the LLM's entities of each classified cluster as its subjects for the entity-conflict guard: templated headlines ("Osaic Wealth data breach affects 3.3M individuals" / "Proliance Surgeons data breach affects 1.69M individuals") share five title words at cos ≈ 0.88. With an LLM configured, such merges wait until both clusters are classified, and clusters classified since the last pass are checked again. Without an LLM the curated entity list is all there is.

    The kept cluster has more outlets, then more articles, then the earlier first sighting. Each rank run checks clusters updated or classified since the last successful rank run (minus 30 min); `pnpm job merge` checks the whole 72 h window.

43. **What a merge moves:**
    - articles, reactions (deduplicated per device and emoji), shares, Top-5 history (deduplicated per snapshot) and `digests.cluster_ids`;
    - the classification, if the kept cluster has none, and the breaking-alert mark.

    The dropped cluster's summaries are deleted, since its content changed. `cluster_merges` maps old ids to the surviving cluster in one hop, so shared `/story/<old-id>` links keep working (Phase 5 redirects).

44. A cluster's `first_seen_at` is the earliest fetch among its members, so re-clustering or merging never makes a story look newer than when we first saw it.
45. **Cold start:** on a fresh database every cluster is first seen within the last hour or two, so the `first_seen_at − 6h` floor briefly treats week-old articles as 6–8 h old. With assumption 37 they only rank if they carry coverage or engagement, and the effect fades after the first day of ingest.

### Gemini live (Phase 3 follow-up, 2026-12-03)

46. **Free-tier embedding quota is 100 texts per minute per model**: every text in a batch counts as one request (quota id `EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier`). `EMBED_TEXTS_PER_MINUTE` (default 100) paces batches in a sliding 60 s window. A 429 whose `RetryInfo` delay is ≤ 65 s is waited out; a longer one cools down that model only (at least 5 min), and a per-day quota cools it down as `quota`. A cold ingest of ~700 articles takes ~7 min to embed on the free tier.
47. **Semantic thresholds are 0.92 / 0.86** (the env defaults; SPEC starts at 0.86 / 0.78). Measured on 730 live articles with `gemini-embedding-2`: unrelated tech headlines score 0.65–0.82, different stories of one type (breaches, funding rounds, papers) up to ~0.90, and the same story ≥ 0.92. The spec values built 32-outlet clusters.
48. **Similarity to a cluster is the weaker of its centroid and its closest member.** An averaged centroid drifts towards "generic tech news" and pulled in unrelated articles; the member term also stops one close article from attaching a story far from the cluster's centre.
49. **A cluster's representative is its most central headline** (content ok first, plus 0.1 × source weight, then earliest), so a newsletter roundup ("The Download: …") or a niche outlet no longer headlines a story.
50. **Entities only assist a semantic-band match when the headlines also share a word**: two IBM posts on the Hugging Face blog matched at 0.861 on shared entities alone.

### Web feed (Phase 5, 2026-12-03)

51. **A story's time is `story_at`**: its earliest publish time, clamped to [first seen − 6 h, first seen]. An old article resurfacing today is news from today, and a future-dated one is not trusted. Windows (6h / 24h / 7d), the "new" sort and the cards all use it.
52. **Keyset cursors, not offsets**: the last row's sort key plus its id, base64url JSON. Hot scores change on every rank run, so a page boundary can shift between requests; the client de-duplicates by id instead of locking a snapshot.
53. **Top 5 until Phase 6**: without a `top_picks` snapshot for the IST day, the strip shows the five hottest tech-relevant, non-promotional stories from the last 36 h, at most two per category, skipping stories shared in the last 7 days. It is titled "Hottest right now" instead of "Picked for the group".
54. **Favicons only, no publisher images**: cards and story pages show outlet favicons, never thumbnails (faster pages, no hotlinking, no copyright question). `/api/favicon` fetches through `util/http.ts` from Google's favicon service, and only for outlet domains stored in the last 30 days; anything else gets a letter tile, so the route is not an open proxy. For the same reason `next/image` has no `remotePatterns`.
55. **Excerpts** are ≤ 30 words of the feed's own description. A description that only repeats the headline gets no excerpt; one that opens with the headline loses it unless the headline runs on into a sentence. `content_text` is never sent to the browser.
56. **The first page is server-rendered**; filters and search change the URL with `history.pushState` and fetch `/api/feed` through TanStack Query, so tabs switch without a full navigation. Every filter is also a plain link and search is a GET form, so filtering and search work without JavaScript (only later pages need it).
57. **Relative times render against the server's request time** on first paint (no hydration mismatch) and tick every minute after that; the tooltip shows the absolute IST time.
58. **`loading.tsx` lives only in the `app/(home)` route group.** A `loading.tsx` above a page makes the page stream, and a streamed page cannot change its status: `notFound()` answered 200 and `permanentRedirect()` could not send a 308. Story and about pages render whole, so they return real 404s and 308s.
59. **E2E runs a production build** (port 3100) against `TEST_DATABASE_URL`, seeded with four synthetic stories, with `LLM_PROVIDER=mock` and the installed Google Chrome (`PW_CHANNEL=` switches to Playwright's bundled Chromium). Favicon requests are answered in the browser, so the server makes no outbound requests during the tests.

### Summaries, Top 5 and sharing (Phase 6, 2026-12-03)

60. **"≤ 3 taps" counts from the open page.** Every Top 5 card and story card has the share button, so tap 1 is "Send to WhatsApp". On a phone (coarse pointer + Web Share API) it opens the share sheet with the message; tap 2 is WhatsApp and tap 3 picks the group. Elsewhere it opens `https://wa.me/?text=…` (the WhatsApp app or WhatsApp Web). If the share sheet fails (other than the user cancelling it) or a popup blocker refuses `window.open`, the page itself goes to wa.me. The message is built in the browser, inside the tap, from data already on the card: no request can delay it, and the browser keeps the user gesture that `navigator.share` and `window.open` need.
61. **Message content (SPEC §9).** `{hook}` is the picker's hook, else the cached WhatsApp blurb (≤ 3 lines); the bullets are the first two TL;DR bullets. Any of those lines that only rephrases the headline (≥ 70 % of its content words already in it) is left out, and missing parts are skipped rather than generated during the tap. WhatsApp formatting characters inside outlet text (`*`, `~`, backticks, `_` at word edges) become look-alike characters, so a headline can't bold or strike the rest of the message. The link is the original article (`SHARE_LINK_TARGET=original`, the default) or our story page (`story`).
62. **LLM calls follow a user's tap or a job, never a page view.** Summaries are generated when someone taps Summarize or a tab, or by the picker's pre-generation. The story page shows cached summaries but never generates on load, so crawlers and link previews cost nothing. The per-device rate limit counts generations only; cache hits are free.
63. **Summaries fall back from the smart model to the fast one** when the smart model is overloaded (5xx after 3 tries) or out of quota. The extractive "Quick excerpt" is used only when neither answers, a cap is reached or the output stays invalid, and fallbacks are never stored. On 2026-12-03 `gemini-3.8-flash` answered 503 "high demand" all morning, then hit its free-tier daily request quota after ~20 requests (the failed ones counted); all 26 pre-generated summaries came from `gemini-3.5-flash-lite`.
64. **An overloaded model pauses.** Once its retries all end in 5xx, a model is skipped for 2 min, doubling while it stays overloaded (2, 4, 8, 16, then 30 min) and resetting at its next success. Failed requests count against the daily caps (`llm/usage.ts`), so without the pause a long outage would use up the summary cap on failures.
65. **Hooks must add to the headline.** The hook sits right under the headline (Top 5 card, WhatsApp message), so the prompt says not to rephrase it: the first live run gave five hooks that restated their headlines. A hook that still does (the test in assumption 61) is dropped, and the previous run's hook is used if it passes. The WhatsApp blurb prompt has the same rule. After the change, 4 of 5 live hooks added a detail; the fifth (67 % overlap) stays.
66. **Picker rules beyond SPEC §6.3:**
    - "Similar to a recent share" means cosine ≥ 0.80, or title Jaccard ≥ 0.5 when either story has no vector (lexical mode), against stories shared in the last 3 days.
    - Stability: a previous pick is replaced only by a candidate that scores ≥ 10 % higher and fits the category limit. A story shared today stays in today's list (pinned), although shared stories are no longer candidates.
    - The learnable rule (a Research or Dev Tools & Open Source story scoring ≥ 0.5) also keeps the only learnable pick from being replaced by a non-learnable one.
    - A story missing from the LLM's reply gets a neutral 5/10 rubric. With no LLM at all, `share_score` is the hot percentile alone and the previous hooks are kept.
    - A `skip_reason` from the LLM excludes the story for that run.
67. **Pre-generation after each picker run:** TL;DR + WhatsApp blurb for the Top 5, then TL;DR for the 20 hottest stories updated in the last 48 h. Cached ones cost nothing; a cap, quota or missing key stops the run.
68. **Identity without login:** a random UUID v4 device id in localStorage and the `tp_device` cookie (400 days, SameSite=Lax, Secure on https). The nickname (NFC, control/bidi/zero-width characters removed, at most 24 characters) is asked once, after the first "Yes", and "Skip" is remembered. Both travel as `x-device-id` / `x-nickname` headers, with the cookies as fallback. Nicknames are neither unique nor verified; they only label shares.
69. **Rate limits** (Postgres, fixed window per IST day) apply per route to device + IP, plus a per-IP total, so clearing storage doesn't reset them: summary 30/150, shared 40/200, chat 20/100, react 120/600 (device/IP). The IP is the leftmost `X-Forwarded-For` entry, which a client can forge; the daily LLM caps stay the hard budget.
70. **JSON POSTs require `Content-Type: application/json`** (415 otherwise). A cross-site form can't send that type without a CORS preflight, which the API never approves, so the POST routes need no CSRF token.
71. **No shadcn/ui primitives.** The nickname sheet is a native `<dialog>` (`showModal` gives the focus trap, Escape, top layer and inert background); "Posted it to the group?" is a non-modal bar the page stays usable behind, hidden 2.5 s after an answer. Summarize opens an inline panel with tabs (TL;DR, Simple, Why it matters, Key terms; WAI-ARIA tabs with manual activation) instead of a mode menu: one tap shows the TL;DR, and each other tab generates on first open. AI text is labelled "AI summary · can contain mistakes · read the original"; the fallback is labelled as an excerpt and offers a retry. The WhatsApp blurb is not a tab: it only feeds the share button.
72. **Bedrock and OpenAI adapters** implement the same `LLMProvider` contract and are unit-tested against fake SDK clients (error mapping, JSON mode, fallbacks, streaming), but not live: that needs AWS or OpenAI credentials. Bedrock asks for JSON through `outputConfig.textFormat` and remembers models that reject it (the schema then goes into the system prompt); OpenAI uses the Responses API.
