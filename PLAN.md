# DailyTea — build plan

Source of truth for requirements: [SPEC.md](SPEC.md). This file breaks the spec's phases (§15) into
tasks, fixes the folder tree, and records every assumption made instead of asking.

Status legend: `[ ]` todo · `[x]` done · `[~]` built but not yet verified live (needs a key/credential)

---

## Phase 1 — Foundation

- [x] pnpm workspace (`apps/*`, `packages/*`, `services/*`), root scripts, `tsconfig.base.json` (strict)
- [x] ESLint 9 flat config (typescript-eslint) + Prettier; `pnpm lint`, `pnpm typecheck`, `pnpm format`
- [x] `docker-compose.yml` with `pgvector/pgvector:pg18` (Postgres 18, port 5433), healthcheck, named volume, `dailytea_test` DB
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

- [~] `llm/bedrock.ts` (Converse), `llm/openai.ts` (Responses API); `LLM_PROVIDER` switch. Built and unit-tested against fake SDK clients (assumption 72). Live check on 2026-12-03: this AWS account's Bedrock quotas for Nova Lite and Nova Micro are 0, so Bedrock refused the first call ("Too many tokens per day"). The adapter reported it as a rate limit, which makes the client fall back (assumption 111). OpenAI still needs a key.
- [x] Summaries: modes tldr/simple/why/terms/whatsapp, prompts, zod, cache-first by `(cluster, mode, content_version)`, extractive fallback, pre-generation; smart model with the fast one as backup (assumptions 62–64); `POST /api/story/[id]/summary`
- [x] Share picker (§6.3): candidates, batched LLM rubric, `share_score`, constraints, stability, `top_picks` (`pnpm job share-picker`; assumptions 65–67). The strip is now "Picked for the group"
- [x] `whatsapp/` formatters (story, digest ≤1500 chars, escaping) + snapshot/length tests; wa.me + `navigator.share`
- [x] Nickname sheet (device_id), "Posted it to the group?" flow → `shares` (`POST /api/story/[id]/shared`; cards show "Shared by {nickname} · 2h ago"); `s` / `w` shortcuts
- [x] Postgres fixed-window rate limiter; summary/react/chat limits (the react and chat routes arrive in Phase 8)
- [x] E2E (phone + desktop): one tap sends the exact message (share sheet on phones, wa.me on desktop), Yes → nickname → "Shared by", Not yet, Summarize tabs (cached TL;DR, a mode generated on demand), the story page's summary, Copy, `s` / `w`, no sideways pan on phones
- [x] Verify: open site → WhatsApp with formatted message in ≤3 taps → commit (2026-12-03, dev server on the live DB with Gemini. Phone (Pixel 7 emulation): tap 1 "Send to WhatsApp" opens the share sheet with the 520-character message, tap 2 picks WhatsApp. Desktop: click 1 opens wa.me with the same text. Live picker: 30 candidates scored in one call; 26 summaries pre-generated on the fast model while `gemini-3.8-flash` answered 503s; all five modes generated live)

## Phase 7 — AWS deploy (RDS + Lambda + CloudFront)

- [x] `infra/base.yaml` (`pnpm deploy:base`): RDS PostgreSQL 18.7 db.t4g.micro (pgvector 0.8.6, TLS forced, public endpoint, deletion protection, snapshot on delete), artifacts bucket, `dailytea-alerts` SNS topic, `dailytea-monthly` AWS Budget ($5, actual 80 % + forecast 100 %)
- [x] `services/jobs`: thin handlers (`ingestDispatch`, `ingestWorker`, `processWorker`, generic `scheduled` with `JOB_NAME`), esbuild bundle + jsdom copied from the lockfile install, SSM loader (`@dailytea/core/aws`, once per cold start)
- [x] `services/jobs/template.yaml`: 8 functions for the Phase 7 jobs (Phase 8 adds digest, trends, quiz and admin-run), ScheduleV2 in Asia/Kolkata, IngestQueue/ProcessQueue + DLQs, reserved concurrency 3/2, 14-day log groups, metric-math alarms → SNS
- [x] `cleanup` job (SPEC §12 pruning + closing runs that never finished)
- [x] `services/web`: Next standalone on Lambda + Lambda Web Adapter (streaming function URL) behind CloudFront; origin secret header checked in `middleware.ts`; viewer IP from a CloudFront function
- [x] `samconfig.toml` ×2, `pnpm deploy:base|jobs|web`, `pnpm aws:secrets`, `pnpm prod <migrate|seed|job|hot|status>`, `pnpm logs:<fn>`
- [x] RDS migrated and seeded (38 sources), SSM `/dailytea/prod/*` filled (27 parameters then, 31 since the Bluesky credentials: assumption 79)
- [~] Verify: 24 h of self-updating with zero failed jobs (`pnpm prod status 24`); budget alert exists → commit. The window restarted on 2026-12-03 at 09:55 UTC (15:25 IST). From 09:37 UTC, the Phase 8 jobs deploy shipped a bundle in which every scheduled function crashed before its job started (assumption 97), so those runs never reached `job_runs`: only Lambda's Errors metric shows them. The 24 h are up on 2026-12-04 at 15:25 IST. Check both `pnpm prod status 24` and the Errors metric of every `dailytea-*` function. First 45 min after the fix: 0 failed runs, 0 Lambda errors. Budget `dailytea-monthly` ($5) → `dailytea-alerts` → the owner's e-mail (subscribed and confirmed on 2026-12-03, assumption 75)

## Phase 8 — V2

- [x] Digest job + `/digest/today`, `/digest/[date]`, archive, OG image (`next/og`), push reminder
- [x] Reactions + group picks (`/group`) + share history; `group_boost`
- [x] Trend radar (entity_counts, trends, `/trends`, entity-filtered feed)
- [x] Ask about this story (streamed, non-stream fallback, 6 turns/session, 20/day)
- [x] Weekly quiz (generation with supporting sentences + validation, `/quiz`, leaderboard, practice mode, share score)
- [x] PWA (manifest, icons, service worker, offline feed cache, iOS install hint) + push prefs + breaking rule
- [x] Admin (`/admin`: token login → httpOnly cookie; sources health/toggle/weights; ranking sliders + live preview; LLM usage vs caps; job log + run buttons; bot status; purge by nickname)
- [x] Verify each on production → commit. Checked on 2026-12-03 against the function URL, with production data:
  - **Digest**: the job stored 2026-12-03's digest (5 stories, 1,401 characters) and sent its reminder to 0 subscribers (none existed yet). `/digest/today`, `/digest/2026-12-03`, the archive and the OG image (PNG) return 200, and the bot's view reads `stored`.
  - **Reactions**: a reaction toggled on and off. `/group` returns 200.
  - **Trends**: the job stored 50 terms. All read "new" on day 1 (assumption 101).
  - **Ask**: streamed an NDJSON answer that ended with `done`.
  - **Quiz**: admin "Regenerate quiz" ran on `dailytea-admin-run` and built 10 questions, all from the model, 0 dropped (34 s, `gemini-3.5-flash-lite`, after the assumption 98 fix). `/quiz` showed it with the leaderboard, and it was then removed (assumption 100).
  - **PWA and push**: manifest, icons and `sw.js` (`no-cache`) are served. A live round trip in headless Chrome passed: subscribe through the bell sheet (FCM endpoint, row stored), the server pushed to that endpoint only (sent 1), the service worker showed the notification, and "Turn off" deleted the row.
  - **Admin**: a wrong token gets 401. Login sets the cookie, and `/admin` returns 200 with source health (36 ok / 1 warn / 1 off), LLM usage (102 of 800), the job log and the bot status (disabled). "Run now" answers 202. Purge by nickname is covered by the integration tests only.
  - **Client IP**: the fix (assumption 77) was verified on production: forged `X-Forwarded-For` values never reach the rate-limit keys.
  - Gates: `pnpm check`, `pnpm test:int` (147) and `pnpm test:e2e` (40 passed, 4 phone-only skips).

## Phase 9 — Optional WhatsApp bot (only after you confirm)

Confirmed on 2026-12-03 ("complete all the phases dont ask"). The bot ships switched **off** (`ENABLE_WA_BOT=false`). Linking it needs a spare number and a phone in your hand.

- [x] `services/wa-bot` (Baileys, Docker, QR login, persisted auth, `wa-bot:groups`, node-cron digest post, idempotent, `/health`, logout push). Assumptions 102–107; how to run it is in `services/wa-bot/README.md`.
- [x] Site side: `GET/POST /api/bot/breaking` (the optional breaking post), next to the Phase 8 `/api/bot/status` and `/api/digest/*`.
- [x] Verified without WhatsApp:
  - `pnpm wa-bot:check`: typecheck and 36 unit tests against fakes. They cover posting once, a crash between sending and telling the site, the catch-up window, the breaking rules, and the reconnect decision for each close code.
  - 4 integration tests for the breaking post.
  - Image `node:26-slim` built and run through compose with the defaults: `/health` returns 200 "disabled", Docker marks it healthy, the process runs as `node`, and `down` takes 1 s.
  - Production, after deploying the site (2026-12-03): `GET /api/bot/breaking` returns 401 without or with a wrong token, and `{"story": null}` (`no-store`) with `BOT_TOKEN`. POST returns 404 for an unknown story, 400 for a bad id and 415 for a non-JSON body. `GET /api/digest/today?format=whatsapp` with `BOT_TOKEN` returns today's stored digest: `X-Digest-Date: 2026-12-03`, not yet posted, 1,401 characters.
  - Gates: `pnpm check`, `pnpm test:int` (151), `pnpm test:e2e` (40 passed, 4 phone-only skips), `pnpm wa-bot:check` (36).
- [ ] Acceptance (needs you): "posts the digest once to a test group, idempotently". Link the spare number and point the bot at a test group. Then follow the README's "Check it once": one post, and a restart sends nothing.

## Phase 10 — Hardening & docs

- [x] Error and empty states sweep: every page against an empty database and a stopped one; 404 pages for missing digests and quizzes, `global-error.tsx`, admin empty states (assumption 108)
- [x] README rewrite: quick start, configuration, how it works, ranking, the site, deploying to AWS, costs, "Operating DailyTea" (is it working, adding a source, tuning ranking, costs and quotas, switching the LLM provider, when a source breaks), tests, the bot
- [x] `docs/`: `architecture.md` (one Mermaid diagram, checked with mermaid 11.17.2's parser) and 7 screenshots: home (desktop and phone), story, digest, trends, quiz, admin (assumption 112)
- [x] Deploy and setup fixes found while writing it: `CONFIG_VERSION` restarts functions after a configuration change (assumption 110), `spawnCommand` (assumption 109), `gen:tokens --write` (assumption 115), the alarm-cost correction (assumption 82), Bedrock's live result (assumption 111)
- [x] Verify: a fresh clone set up by following the README alone (assumption 113)
- [x] Gates: `pnpm check` (unit tests: core 273, jobs 5, web 21), `pnpm test:int` (151), `pnpm test:e2e` (40 passed, 4 phone-only skips), `pnpm wa-bot:check` (36); Prettier clean repo-wide. Deployed web and jobs on 2026-12-03 at 12:14 and 12:16 UTC; both builds scanned clean before and after. All 13 functions carry `CONFIG_VERSION=eb8c7c30d1ce`, and every page returns 200 on production. A missing digest or quiz answers 404 with its own page → commit

---

## Final folder tree

```
dailytea/
├─ apps/web/                         Next.js App Router site + API route handlers (thin)
│  ├─ app/                           pages: /, story/[id], digest/{today,[date]}, trends, group, quiz, about, admin
│  │  └─ api/                        feed, story/[id]/{summary,chat,react,shared}, top5, trends, digest, quiz, push, admin/*
│  ├─ components/                    story card, Top 5 strip, summary panel, share flow, quiz, admin/ (hand-rolled, no shadcn/ui)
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
├─ services/web/                     packages the site for Lambda (Next standalone + Web Adapter) + CloudFront template
├─ infra/base.yaml                   artifacts bucket, alerts topic, budget (the database is Neon)
├─ services/wa-bot/                  OPTIONAL Baileys bot (Docker), off by default
├─ scripts/                          ingest-once, sources-check, seed, gen-vapid, calibrate-clusters, gen-tokens
├─ docs/                             architecture.md (Mermaid), screenshots/ (the README's images)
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
20. **robots.txt applies to crawled pages**: scrape_list pages, GitHub Trending and article extraction. It follows RFC 9309 (4xx → allowed, 5xx/unreachable → disallowed) and is cached 24 h per process. Feeds and JSON APIs are fetched as feed-reader traffic: Google News' robots.txt disallows `/rss/search` for `*`, but that RSS exists for readers and the spec mandates it. We always send the honest `DailyTeaBot/1.0 (+SITE_URL/about)` User-Agent.
21. **GitHub Trending pages carry no `?since=daily`.** GitHub's robots.txt disallows `/*?since=*`, and `/trending` already defaults to daily.
22. **VentureBeat AI is seeded disabled.** Its feed answers 429 to our honest User-Agent (2026-12-03), and we don't spoof User-Agents. It can be re-enabled from /admin.
23. Meta AI's blog server-renders about 10 posts, and the newest was months old on 2026-12-03, so it is usually `EMPTY`. It stays enabled (hourly, cheap) to catch new posts.

### LLM

24. Without an LLM key the app still works: lexical clustering, source default category, heuristic entities, extractive summaries, share picker on hot score only. Every AI feature degrades rather than fails.
25. Zod 4's built-in `z.toJSONSchema` produces the JSON schema sent to providers; responses are still zod-validated.

### Infra

26. Lambdas are bundled by our own esbuild script (pnpm `workspace:` deps break SAM's npm-based esbuild builder); `sam deploy` ships the bundles.
27. Local Postgres 18 (`pgvector/pgvector:pg18`, pgvector 0.8.7) on port 5433. Production was Amazon RDS for PostgreSQL 18.7 (pgvector 0.8.6, assumption 73) until 2026-12-04 and is now Neon (PostgreSQL 18, pgvector 0.8.7, assumption 118): `DATABASE_URL` is Neon's pooled URL and `DATABASE_URL_UNPOOLED` the direct one, for migrations.
28. Secrets: `.env.local` at the repo root for every package (Next loads it with `process.loadEnvFile` in `next.config.ts`, because `@next/env` only reads `apps/web`); SSM `/dailytea/prod/*` in AWS.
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
54. **Favicons only, no publisher images** (replaced by assumption 123 on 2026-12-04): cards and story pages show outlet favicons, never thumbnails (faster pages, no hotlinking, no copyright question). `/api/favicon` fetches through `util/http.ts` from Google's favicon service, and only for outlet domains stored in the last 30 days; anything else gets a letter tile, so the route is not an open proxy. For the same reason `next/image` has no `remotePatterns`.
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

### AWS deploy (Phase 7, 2026-12-03)

73. **Database: Amazon RDS, not Neon** (your call: "use aws"). _Replaced by Neon on 2026-12-04, assumption 118._ PostgreSQL 18.7 on db.t4g.micro, 20 GB gp3, single-AZ, encrypted, in the default VPC of ap-south-1 with a public endpoint: the Lambdas run outside a VPC (they need the internet; a NAT gateway would cost ~$33/month), so the security group allows 5432 from anywhere. RDS forces TLS (`rds.force_ssl=1` is the PG 15+ default), the client verifies the certificate against the bundled ap-south-1 RDS roots (`db/rds-ca.ts`), and the 40-character master password lives only in SSM (`/dailytea/db/MASTER_PASSWORD`, resolved by CloudFormation). Deletion protection on, final snapshot on stack delete.
74. **Cost** (until 2026-12-04, assumption 118): RDS is the only always-on resource: about $15/month for the instance, $2.6 for storage and $3.6 for its public IPv4 address (≈ $21/month in Mumbai). This account is on the AWS Free plan (credits; they also pay for RDS), and the plan **rejects backup retention above 1 day** ("exceeds the maximum available to free tier customers"), so backups are kept 1 day until the account moves to the paid plan (`DbBackupRetentionDays`). Lambda, SQS, Scheduler, SSM, CloudFront and CloudWatch stay within their free tiers at this volume.
75. **Budget**: SPEC's $5/month AWS Budget, account-wide, measured after credits (the default). Alerts at 80 % of actual and 100 % of forecast go to the `dailytea-alerts` topic; set `ALERT_EMAIL` when running `pnpm deploy:base` to get them by e-mail (AWS sends a confirmation link). No e-mail is subscribed by default. Production has one since 2026-12-03, the owner's (at their request, confirmed). The address is in the stack's `AlertEmail` parameter only, never in the repo. Later `pnpm deploy:base` runs without `ALERT_EMAIL` keep it, because `aws cloudformation deploy` reuses a parameter's current value when no override is given.
76. **Web hosting: Lambda + function URL, CloudFront optional (instead of Amplify).** Connecting Amplify to a Git repo needs a one-time browser install of the Amplify GitHub App (and a remote repo). The site runs as Next.js `output: 'standalone'` on a Lambda function (arm64, 1 GB) with AWS Lambda Web Adapter (layer v29) and a streaming function URL, so response streaming works (Amplify classic doesn't support it). CloudFront (PriceClass_200 for Indian edges) is built into the template behind `EnableCdn`, but this account can't create distributions yet ("Your account must be verified before you can add new CloudFront resources": AWS Support verifies it on request). Until then the site is the function URL itself; after verification, `ENABLE_CDN=true pnpm deploy:web` puts CloudFront in front (the script then keeps that choice). `pnpm deploy:web` is a build + `sam deploy`, not a git push.
77. **Client IP and origin protection** (`CLIENT_IP_SOURCE`). Without CloudFront (for now), the function URL passes the client's `X-Forwarded-For` through exactly as sent: it does not append the caller, and a forged value reached the rate-limit keys (found on production, 2026-12-03). So `clientIp()` (`function-url`) reads only the Lambda event's `requestContext.http.sourceIp`. Lambda Web Adapter forwards it as the JSON header `x-amzn-request-context` and overwrites any copy a client sends. No valid IP there means no IP, never a forgeable header. Locally it takes the first entry (`first-forwarded`). With CloudFront (`cloudfront`): CloudFront adds a secret `x-origin-verify` header (an SSM String parameter at `/dailytea/web/ORIGIN_VERIFY_SECRET`, outside `/dailytea/prod/` so only the CDN setup hands it to the function) and `middleware.ts` answers 403 without it; a CloudFront function copies the viewer's IP into `x-viewer-ip` and the public host into `x-forwarded-host`, and `clientIp()` trusts only `x-viewer-ip`. (Origin Access Control for Lambda would need every POST to carry a body SHA-256 header, which browsers don't send.) In production this replaces assumption 69's "leftmost entry".
78. **Caching**: HTML and APIs are not cached at the edge (managed CachingDisabled + AllViewerExceptHostHeader); `/_next/static/*` uses CachingOptimized; `/api/favicon` is cached per `?d=` for as long as the origin's max-age.
79. **Configuration lives in SSM** `/dailytea/prod/*` (31 parameters since the Bluesky handle and app password joined on 2026-12-03, assumption 116): `pnpm aws:secrets` copies settings (an allowlist, `ENABLE_WA_BOT` included since Phase 9) and API keys from `.env.local`, generates production-only `ADMIN_TOKEN`, `BOT_TOKEN`, VAPID keys and the origin secret once, and derives `DATABASE_URL` / `SITE_URL` from the stacks. `VAPID_SUBJECT` is the site's /about URL (push services accept an https contact; no personal e-mail). Read a value with `aws ssm get-parameter --name /dailytea/prod/ADMIN_TOKEN --with-decryption --query Parameter.Value --output text`.
80. **Queues**: one message per source (IngestQueue, batch 1) and per article (ProcessQueue, batch 10, 20 s window). Workers are limited with the event source's `MaximumConcurrency` (3 and 2; reserved concurrency set to the same values) rather than reserved concurrency alone, which throttles SQS pollers and can push messages to the DLQ. `processWorker` stays at 2 because embedding pacing is per process (Gemini free tier: 100 texts/min). Visibility timeouts are 6 × the worker timeout; 3 receives, then the DLQ. The dispatcher re-queues articles still unprocessed after 2 h.
81. **Schedules** (replaced by the bursts of assumption 119 on 2026-12-04; Asia/Kolkata, staggered so each step sees the previous one's output): ingest at :00/:20/:40 from 07:00 (hourly from 00:00 to 06:59), engagement at :05/:25/:45, classify at :10/:30/:50, rank at :12/:27/:42/:57, share picker hourly at :15 from 08:15 to 23:15, cleanup daily at 03:00. Scheduled functions don't retry failed runs (the next run comes soon); Scheduler retries only failed invocations, for at most 5 minutes.
82. **Alarms**: a metric-math alarm takes, per hour, the largest error count of any pipeline function (`MAX([e1…e8])`) and alarms above 5 (SPEC §13.1). CloudWatch bills a metric-math alarm per metric in its expression, so this is still 8 alarm metrics, not one alarm (corrected in Phase 10: the three alarms are 14 alarm metrics, 10 of them free, about $0.40/month). An alarm holds at most 10 metrics, so the Phase 8 functions (digest, trends, quiz, admin-run) have their own, which fires on any error: they run rarely, and a failure means a missing digest or quiz. A third alarm fires when either DLQ holds a message. All go to `dailytea-alerts`.
83. **Retention (cleanup job, daily 03:00; 04:10 since assumption 119)**: article text after 14 days and untouched stories after 60 (SPEC §12; stories that were shared, in a digest or in a quiz stay), job and source runs after 30 days, Top 5 snapshots after 30, trends after 7, entity counts after 45, LLM usage after 180, rate-limit windows after 2. Runs still `running` after an hour are marked failed ("the run timed out or crashed"), so Lambda timeouts show up in the job log.
84. **Deploy artifacts** go to our own bucket (`dailytea-artifacts-<account>-<region>`, objects expire after 30 days) rather than SAM's shared managed bucket. All stacks and resources are named and tagged `dailytea`.
85. **Builds run on Windows, functions on Linux arm64**: both bundles are pure JavaScript (no `sharp`: the site doesn't use `next/image`), the jobs bundle is ESM with a `createRequire` banner, and `run.sh` is written with LF line endings at build time. The build scans clean for `.env.local` values (scratch check before each deploy).

### V2 features (Phase 8, 2026-12-03)

86. **Lambda and `require(esm)`**: the Node runtime on Lambda starts Node with `--no-experimental-require-module`, and jsdom 31 (through `html-encoding-sniffer`) `require()`s the ESM-only `@exodus/bytes`. The jobs functions set `NODE_OPTIONS=--experimental-require-module`, the override AWS documents for this. The flag is called experimental in the runtime notes, so recheck it after runtime updates (`ERR_REQUIRE_ESM` in `pnpm logs:process-worker` means it broke).
87. **Digest**: the 08:30 IST job (`DIGEST_TIME`; template parameter `DigestSchedule`) stores today's digest from the latest Top 5 snapshot plus up to 3 rising trend terms, and pushes the reminder once. Before that, `/digest/today` shows a live **preview** (not stored); a caller with `BOT_TOKEN` or `ADMIN_TOKEN` materializes it. "Posted it to the group?" (or the bot) sets `posted_at` once and records a share for each story (`channel = 'bot'` and no nickname for the bot); a posted digest is never rebuilt. Each item links to the original article (`SHARE_LINK_TARGET`), the digest page's link heads the message, and the OG image lists the five headlines.
88. **Reactions** are toggles (🔥 🤯 👀 🧠; one of each per device and story). Cards show counts; which ones are "mine" comes from the server on the story page and from this device's memory (localStorage, 300 stories) on cached feed cards. **Group picks** = most distinct reactors in the last 48 h; reactors feed the hot score's `group_boost` (Phase 4).
89. **Trends**: hourly at :25 (after the :12 rank run) the job recounts canonical entities per hour (`entity_counts`) and stores a snapshot: rising = (count_24h − baseline_daily_7d) / √(baseline_daily_7d + 1), entities need ≥ 2 stories in 24 h, "new" means first seen within the 7-day window, plus a 7-day sparkline. Entity links open the feed filtered by that entity (case-insensitive) over 7 days.
90. **Ask about this story**: answers stream as NDJSON events (`{type: delta|done|error}`), so a buffering proxy still delivers the whole answer, and the client can read the body in one piece. Context = the cached summaries + the cluster's article texts (trimmed); the prompt says to answer only from them and to say so otherwise. Limits: 6 questions per conversation (client and server), 500 characters each, 20 per device a day. `llm/client.ts#streamText` falls back to one `generateText` call when the stream fails before its first chunk. A closed tab aborts the model call.
91. **Quiz**: the model writes 12 candidates from the week's top 20 stories (peak hot score + 0.5·ln(1 + shares)). A question survives only with exactly one correct option, a supporting sentence found in the source text (substring or ≥ 85 % trigram overlap) that contains the answer, and at most 2 questions per story (one each first). Options are shuffled with a seeded RNG (stable per week). If fewer than 10 survive, cloze questions built from headlines and entities fill up; fewer than 4 in total → no quiz that week. The server checks the current quiz one answer at a time (locked, one attempt per device, `index` must be the next question); older quizzes are practice mode (answers sent with the page, no leaderboard). Regenerating (admin) deletes that week's attempts.
92. **PWA**: a hand-written `public/sw.js` (the Next.js PWA guide's approach) instead of Serwist/next-pwa, which add a bundler plugin this build doesn't need. Cache-first for hashed `/_next/static/` files and icons; network-first for the home page, `/api/feed` and `/api/top5`, so the last loaded feed stays readable offline; an offline page otherwise. It is registered only in production builds (`updateViaCache: 'none'`, served `no-cache`), and Playwright blocks service workers. Icons are drawn with `next/og` (no binary assets in git).
93. **Push**: VAPID web push. Prefs per device: daily digest (on), breaking news (off), and categories, which filter **breaking** pushes only (none picked = all). The digest job sends the reminder; the rank job sends breaking alerts (SPEC §11.6 rule, ≤ 2 a day, quiet 23:00–07:30). Subscriptions are deleted on 404/410 and after 5 failures in a row. iOS gets the "Add to Home Screen" hint: Safari allows web push only from the home screen.
94. **Admin**: the login form checks `ADMIN_TOKEN` and sets a 7-day `tp_admin` cookie holding an expiry and an HMAC keyed by the token (rotating the token ends every session; HttpOnly, SameSite=Strict, Secure on https). `/api/admin/*` also accept `Authorization: Bearer <ADMIN_TOKEN>` for scripts. Run-now on AWS: the web function invokes `dailytea-admin-run` asynchronously with `{job}` from an allowlist (forced ingest dispatch, share picker, digest rebuild, quiz regenerate, rank); reserved concurrency 1, so a second press waits in Lambda's async queue (≤ 1 h). Locally the jobs run inside the web server after the response. Saving ranking weights starts a rank run so the feed follows at once. Login attempts: 10 per device and 30 per IP a day.
95. **Bot status comes from the bot**: the optional bot reports its state (`starting`, `qr`, `connected`, `reconnecting`, `logged_out`) to `POST /api/bot/status` with `BOT_TOKEN` on every change and every 5 minutes; admin shows it, and no report for 20 minutes reads as down. The first `logged_out` report pushes the admin's devices ("WhatsApp bot logged out. Re-scan the QR."). This replaces polling a `/health` URL from the site (`WA_BOT_HEALTH_URL` is gone): the bot's machine needs no open port.
96. **Schedules (Phase 8)**: digest at `DIGEST_TIME` (08:30 IST), trends hourly at :25, quiz Sundays 10:00 IST, each its own small function with 14-day logs.
97. **The jobs bundle is smoke-tested before every deploy.** On 2026-12-03, from 09:37 to 09:55 UTC, every scheduled function crashed on `Object.hasOwn(undefined)`. `admin/jobs.ts` imported `jobs/registry` dynamically while other modules imported it statically. Core is `"sideEffects": false`, so esbuild wrapped the registry in a lazy initializer that nothing ran, and `JOBS` was `undefined`. The fix has two parts:
    - Core has no dynamic imports of its own modules. The web app passes the local runner in instead (`triggerAdminAction(action, { runLocal })`).
    - `services/jobs/build.mjs` now imports the finished bundle and calls `scheduled` with an unknown job name. A bundle that fails this check fails the build.
98. **Gemini reply schemas carry no nested array length limits.** Gemini answered the quiz's schema (≤ 12 questions, each with exactly 4 options) with 400 "too many states for serving". The schema sent to the provider keeps only the innermost limits, and zod still validates every limit on the reply. A unit test checks every reply schema the jobs send.
99. **Push is tested in a persistent browser profile.** Chrome refuses push subscriptions in off-the-record contexts, which is what Playwright's `browser.newContext()` creates ("Registration failed - permission denied"). The production round trip used `launchPersistentContext` with the `notifications` permission. The e2e suite keeps service workers blocked and checks the sheet only.
100.  **The first week's quiz comes from the Sunday run.** The quiz regenerated from /admin on Thursday 2026-12-03 (10 questions, 0 attempts) was deleted after the production check. The scheduled job skips a week that already has a quiz, so leaving it would have kept a quiz built from one day of news. Until Sunday 10:00 IST, `/quiz` shows "The first quiz is on its way". Admin "Regenerate quiz" still replaces a week's quiz on demand (and deletes its attempts).
101.  **Trends need a week of history.** On day 1 every term reads "new" (first seen within the 7-day window), and "rising" scores mean little until the baseline holds 7 days of counts. Nothing to fix; the radar settles after the first week.
102.  **The WhatsApp bot runs beside the site, never inside it.** Baileys keeps a WebSocket session open, so it runs as one always-on container on a small VM (EC2, Lightsail, an Oracle free VM), not on Lambda. It has no database access and makes no LLM calls. It uses only the site's API with `BOT_TOKEN`:
      - `GET /api/digest/today?format=whatsapp`: the first read stores the digest, so what it posts is what the site keeps;
      - `POST /api/digest/{date}/posted {via: 'bot'}`;
      - `GET/POST /api/bot/breaking`;
      - `POST /api/bot/status`.

      Unless `ENABLE_WA_BOT=true` it serves an idle `/health` and never contacts WhatsApp.

103.  **Posting once.** The site's `posted_at` decides: the bot checks it before its random wait and again right before sending, so a "Yes, posted" tap or an earlier bot run wins. A local ledger (`data/ledger.json`) records the send before the bot tells the site, so a crash in between ends with a mark, not a second post. If the digest isn't there yet (no Top 5, a restart, no connection), the bot retries every 10 minutes for 3 hours after `DIGEST_TIME`, then gives up for the day.
104.  **A quiet client.** No message handlers, no history sync, not shown as online, status updates and channels ignored. A random 5–40 s wait and 2–4 s of "typing…" come before each post. At most one digest and one breaking story a day, to one group (`WA_GROUP_JID`). It links as the device "DailyTea bot" (Ubuntu), so it is easy to find and unlink on the phone. The README opens with the SPEC's warning: an unofficial client can get the number banned, so use a spare number.
105.  **Reconnecting** (`src/reconnect.ts`, one decision per close code):

      | Close code                          | What the bot does                                                        |
      | ----------------------------------- | ------------------------------------------------------------------------ |
      | 515 (restart required)              | reconnects at once                                                       |
      | 440 (another session took over)     | reconnects after 10 minutes                                              |
      | 401 (logged out)                    | clears the session and stops; state `logged_out`, which pushes the admin |
      | 403                                 | stops                                                                    |
      | 408 before the device is registered | the QR wasn't scanned in time: stops with state `qr`                     |
      | anything else                       | backs off 2 s × 2ⁿ, up to 5 minutes                                      |

      A stopped bot stays up with `/health` at 503 until someone restarts it (README "When something goes wrong").

106.  **Breaking posts from the bot** (`WA_BOT_BREAKING=true`, off by default):
      - only alerts the rank job already claimed under the SPEC §11.6 rule, within the last 2 hours;
      - never the same story twice: a `channel = 'bot'` share is recorded;
      - at most one per IST day (`settings.wa_bot_breaking`);
      - checked every 15 minutes between 08:00 and 22:00 IST.

      The text is the share button's message under a "🚨 _Breaking_" line, built from cached summaries.

107.  **Packaging.** Node ≥ 24 runs the TypeScript sources directly (type stripping, `erasableSyntaxOnly`), so there is no build step.
      - Docker: `node:26-slim`, `npm ci --omit=dev --ignore-scripts`, the unprivileged `node` user, a HEALTHCHECK on `/health`, and `init: true`.
      - Compose has a fixed project name (`dailytea-wa-bot`), so the session volume is the same whichever folder you run it from. Inside the container, `environment:` fixes the folders and port 8080; `WA_BOT_HEALTH_PORT` changes only the host port.
      - The bot is its own npm package (`baileys` 7.0.1, `node-cron` 4.6, `pino` 9, `qrcode-terminal`, `zod` 4), outside the pnpm workspace. Peer dependencies are off because Baileys' `sharp` isn't needed for text, so `vite` is listed for Vitest.

### Hardening and docs (Phase 10, 2026-12-03)

108.  **Error and empty states.** Every page was opened against an empty database and against a stopped one. Empty: each page shows an empty state or a 404, and the only console errors are those 404s. Database down: pages show `error.tsx`, `/api/health` answers 503, and the APIs answer 500 `{error: {code: "internal"}}`. Added:
      - `not-found.tsx` for `/digest/[date]` and `/quiz/[week]`, which link to today's digest and the current quiz;
      - `global-error.tsx`, which brings its own `<html>` and inline styles because it replaces the root layout;
      - empty rows in admin's sources table and ranking preview that say which command fills them.

      The error page promises nothing it doesn't do. A render error isn't a Lambda error, so no alarm fires for it.

109.  **Spawning `.cmd` files without DEP0190.** pnpm and sam are `.cmd` files on Windows, so they need a shell, and Node ≥ 24 deprecates an argument array together with `shell: true`. `spawnCommand()` (`scripts/_aws.ts`) builds one quoted command line on Windows and passes the array unchanged elsewhere. `services/web/build.mjs` runs a fixed command line.
110.  **Configuration changes restart the functions.** The functions read SSM only when a container starts. SAM names each code upload by a hash of the folder's contents, and the jobs bundle is deterministic, so redeploying unchanged code changed nothing: warm containers kept the old values. Both deploys now pass `ConfigVersion`, a hash of the SSM parameters' names and versions (never the values), into every function's environment as `CONFIG_VERSION`. A changed value therefore restarts every function, and an unchanged configuration leaves the stack alone. `pnpm aws:secrets` says to deploy when it changed something.
111.  **Bedrock stays documented, not wired in.** Live check on 2026-12-03 from ap-south-1 with `apac.amazon.nova-lite-v1:0`: the first call was refused with `ThrottlingException: Too many tokens per day`. Service Quotas shows 0 for the account's Nova Lite and Nova Micro requests and tokens; the daily token quotas can't be adjusted. The templates also don't grant `bedrock:InvokeModel*`: giving every function Bedrock access that the default setup never uses would widen its permissions for nothing. The README's "Switching the LLM provider" lists both requirements.
112.  **Screenshots** (`docs/screenshots/`): production with its real data on 2026-12-03 (retaken on 2026-12-04 for the DailyTea name and mark, on the Neon database), in dark mode, 1280 px wide and a 390 px phone at 2×. The quiz comes from a local build, because the production quiz was deleted (assumption 100). Admin was captured after logging in with the production token, which was read from SSM into memory only. The images show public headlines and job logs only: no nicknames, tokens or e-mail.
113.  **Fresh-clone check** (2026-12-03): HEAD plus the Phase 10 changes, cloned into an empty folder, set up by following the README.
      - Steps: `pnpm install` (690 packages, 1 min), `cp .env.example .env.local`, `pnpm gen:tokens --write`, `pnpm gen:vapid --write`, `pnpm db:migrate`, `pnpm ingest:once` and `pnpm job share-picker`.
      - `pnpm dev`: every page answered 200, unknown story and digest ids 404, the admin login worked with the generated token (a wrong one got 401), and `pnpm check` passed.
      - Three deviations:
        - `pnpm db:up` can't run beside this machine's own checkout, because compose pins `container_name: dailytea-db`. The clone used a `dailytea_fresh` database in that container instead.
        - `ingest:once` ran on 6 sources (`--only`), not all 38.
        - No Gemini key: production shares that key's free-tier quota of 100 embeddings a minute. This also checked the README's keyless fallbacks: lexical clustering, no classification, the Top 5 from the hot meter.
114.  **A keyless Top 5 can hold fewer than five stories.** Without an LLM every story keeps its source's category, and every Hacker News story is Dev Tools. The SPEC's two-per-category rule (§6.3) then left 3 picks in the fresh clone. The rule stays and the README says so.
115.  **`pnpm gen:tokens --write`** fills the empty `ADMIN_TOKEN=` and `BOT_TOKEN=` lines of `.env.local`, as `gen:vapid --write` does. Pasting printed lines at the end would leave two copies of each key.
116.  **Bluesky in production** (2026-12-03). The owner's handle and app password went into `.env.local`, and `pnpm aws:secrets` copied them to SSM (31 parameters). `pnpm deploy:jobs` then restarted the 12 job functions with a new `CONFIG_VERSION`; the web function doesn't read them and kept its own. The first production fetch (19:40 IST) found 119 posts and added 16 new articles in 7.8 s; all 16 were processed a minute later. The 19:45 IST engagement run then re-read 32 Bluesky posts and updated the counts of 8. Bluesky's app shows handles as `@name.bsky.social`, but its login reads an identifier with `@` as an e-mail address and refuses it (`InvalidEmail`, checked live). `env.ts` now drops a leading `@` from `BLUESKY_HANDLE` and the `BLUESKY_WATCHLIST` entries. This is unit-tested, and `pnpm sources:check --only bluesky` with `@` in the handle returned 121 posts. Production's handle has no `@`, so the fix waits for the next deploy.
117.  **Renamed to DailyTea** (2026-12-04, the owner's choice). The packages are `@dailytea/*`. The site, PWA, share text and crawler (`DailyTeaBot`) say DailyTea, and a cup mark replaces the pulse line. AWS names (`dailytea-*` stacks and functions, SSM `/dailytea/*`, `project=dailytea` tags) and the local database (container `dailytea-db`, role and databases `dailytea` / `dailytea_test`) follow it. The local volume was copied to `tech_dailytea-pg`, and the role and databases were renamed inside it, so dev data survived. Production moved to the new names with the Neon move (assumption 118).
118.  **Production database: Neon, not RDS** (2026-12-04, the owner's request; it replaces assumptions 73 and 74). RDS cost about $21/month from credits that end on 2027-03-24, and a database this size (31 MB) doesn't need an always-on instance. Neon's free plan: Postgres 18 with pgvector 0.8.7, 100 CU-hours a month, scale to zero after 5 idle minutes. It has no Mumbai region, so the project is in Singapore (`aws-ap-southeast-1`); a query from the Mumbai Lambdas adds tens of milliseconds, and the site's first request after a sleep about half a second for the wake-up. Compute is pinned at 0.25 CU. The connection strings live in `.env.local` (`PROD_DATABASE_URL`, pooled; `PROD_DATABASE_URL_UNPOOLED`, direct) and in SSM, written by `pnpm aws:secrets`; `infra/base.yaml` lost the RDS instance, its security group and password, and keeps the artifacts bucket, alerts topic and budget.
      - Cutover: the old schedules were paused (reserved concurrency 0), RDS was copied with `pg_dump -Fc` / `pg_restore` (every table's row count and all 52 indexes matched), the production tokens and VAPID keys moved to `/dailytea/prod` (admin logins and push subscriptions keep working), then `dailytea-base`, `-web` and `-jobs` were deployed and the `techpulse-*` stacks deleted. RDS left a final snapshot.
      - The site's address changed with the new web stack (a function URL is random). See assumption 121 for a readable one.
119.  **Jobs run in bursts so the database can sleep** (2026-12-04, replaces assumption 81). Neon counts compute while any query runs, and the old cadence (ingest every 20 minutes, rank every 15) would have kept it awake around the clock: ~180 CU-hours a month at 0.25 CU, over the free 100. Now each step runs once per burst, two minutes after the previous one (Asia/Kolkata): ingest at :00 and :30 from 07:00 to 23:30, engagement at :02/:32, classify :04/:34, rank :06/:36; at night (00:00–06:59) one burst every 2 hours at 00, 02, 04 and 06. Trends follow at :09, the share picker runs hourly at :08 from 08:00, cleanup at 04:10; digest (08:30) and quiz (Sunday 10:00) are unchanged. Estimate: 40 day bursts + 4 night bursts, about 5–6 awake minutes each with the 5-minute suspend delay, ≈ 60–70 CU-hours a month. `pnpm neon:usage` reports the real figure.
120.  **Stale-connection guard** (`db/stale.ts`). A Lambda container frozen while Neon slept still holds the pool's sockets, which the server closed; on thaw, the pool can hand one out before it notices ("Connection terminated unexpectedly"). The guard wraps `pool.connect`, which both `pool.query` and transactions use, and probes a client that has been idle at least 60 s with `select 1` (3 s timeout), destroying and replacing a dead one (up to 4 tries). Recently used clients cost nothing extra. Checked on production on 2026-12-04: with Neon suspended, a warm rank container ran without a connection error.
121.  **A readable address** (open, 2026-12-04). A function URL is random, and `dailytea.vercel.app` and `dailytea.netlify.app` already belong to other sites. `dailytea.pages.dev` was free: a Cloudflare Pages project there can forward every request to the function URL with the origin secret (`middleware.ts`) and the viewer's IP (`x-viewer-ip`, the `cloudfront` mode of assumption 77). Cloudflare's free plan has no end date; Pages Functions share the Workers free quota of 100,000 requests a day. It needs the owner's Cloudflare account and an API token in `.env.local`.
122.  **New mark** (2026-12-04, the owner disliked the stroked cup): a filled cup whose steam is two signal waves (tea + news radar), dark on an orange tile, drawn in `lib/brand-mark.ts` and repeated in `app/icon.svg` (a unit test keeps them equal). Filled shapes stay legible as a 16 px favicon, which the thin strokes were not. Six candidates were rendered at 16–180 px before choosing. Maskable app icons fill the square with orange. The service worker's `VERSION` went to v2 so installed apps drop the old caches.
123.  **Story pictures** (2026-12-04, the owner's request; replaces assumption 54). SPEC §8.3 allows "the thumbnail if the feed provides one", and ingest already stored it (`articles.image_url`, from the feed or the page's `og:image`). A card shows the picture of the representative article, else of another covering article (by source weight), so a Google News story borrows one from an outlet that has it. Only `https://` URLs (no mixed content), no SVG or GIF, and no file named like a logo, placeholder or avatar. The browser loads it straight from the outlet with `referrerpolicy="no-referrer"`: no proxy, because `/_next/image` with remote patterns, or our own image route, would be an open proxy and cost Lambda time. The story page credits the outlet ("Image: TechCrunch"). Without a picture, or when it fails to load, a tile in the category's colour with the outlet's icon keeps the layout. Layout: the feed's top story leads (bigger headline, wide picture), other cards have a thumbnail beside the headline, Top 5 cards have the picture on top with the rank on it, and category chips carry their category's colour. On 2026-12-04 most feed sources had pictures on every item; Google News, AWS What's New and GitHub Trending have none.
124.  **Importance in the hot score** (2026-12-04, "keep more important news on top"). The classify call (already batched, so no extra LLM calls) also rates each story 1–5: 5 industry-shaping (frontier model launch, $1B+ deal, breach affecting millions, landmark ruling) down to 1 minor. `clusters.importance` stores it, and `raw` gains `W_IMPORTANCE · (importance − 3) / 2` with `W_IMPORTANCE` = 0.6 (admin slider "Importance"): a 5 adds 0.6, about what a second outlet adds, so a major launch on one blog rises before the others catch up, while corroboration still dominates. Unrated stories add 0. A 5 also shows the "Major story" chip. Migration 0004 re-queues the last 48 h's ranked stories for classification so they get a rating.
125.  **More sources** (2026-12-04, verified live with `pnpm sources:check`): Techmeme (1.4; read as an editors' pick, `config.aggregator` cleans its "headline; context (Author/Publication)" titles and skips page extraction), BBC Technology, The Guardian, CNBC, Bloomberg, IEEE Spectrum, The Decoder, Entrackr (`/rss`; `/feed` is 404), The Hindu, Apple Newsroom and the Microsoft blog (official), and Google News' Technology front page for India. Moneycontrol and Business Standard answer 403 to the honest user agent, so they are seeded switched off, like VentureBeat. 52 sources, 49 on.
