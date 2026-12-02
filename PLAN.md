# TechPulse — build plan

Source of truth for requirements: [SPEC.md](SPEC.md). This file breaks the spec's phases (§15) into
tasks, fixes the folder tree, and records every assumption made instead of asking.

Status legend: `[ ]` todo · `[x]` done · `[~]` built but not yet verified live (needs a key/credential)

---

## Phase 1 — Foundation

- [ ] pnpm workspace (`apps/*`, `packages/*`, `services/*`), root scripts, `tsconfig.base.json` (strict)
- [ ] ESLint 9 flat config (typescript-eslint) + Prettier; `pnpm lint`, `pnpm typecheck`, `pnpm format`
- [ ] `docker-compose.yml` with `pgvector/pgvector` (Postgres 17), healthcheck, named volume
- [ ] `packages/core/env.ts`: zod-validated env, lazy, context-aware (DB required, LLM keys optional)
- [ ] `packages/core/util/logger.ts` (pino JSON; pretty stream for scripts)
- [ ] Drizzle schema for every table in SPEC §4 + indexes (HNSW cosine, btree, GIN tsvector)
- [ ] Migrations: custom `0000` enabling `vector` (+ `pg_trgm`), generated schema migration, `pnpm db:migrate`
- [ ] DB client: `pg` Pool locally, Neon serverless Pool when the URL is a Neon host
- [ ] `apps/web` Next.js skeleton that boots (`pnpm dev`)
- [ ] Vitest wired in `packages/core`; one smoke test
- [ ] `CLAUDE.md`, README skeleton, `.env.example`, `.gitignore`
- [ ] Verify: fresh DB → `pnpm db:migrate` OK; `pnpm dev` serves; typecheck + lint + test clean → commit

## Phase 2 — Sources & ingestion (local)

- [ ] `util/http.ts`: UA, 10 s timeout, 2 retries (exp backoff + jitter, honours `Retry-After`), ≤2 concurrent/host, body size cap, conditional GET
- [ ] `util/robots.ts`: RFC 9309 semantics (4xx → allow, 5xx/unreachable → disallow), 24 h cache
- [ ] `sources/sources.config.ts` (all sources as data) + `seed` (insert-missing; `--sync` updates url/type/config only)
- [ ] Fetchers: `rss`, `scrape_list` (Anthropic, Meta AI), `hn` (Algolia + Firebase fallback), `bluesky`, `hf_papers`, `github_trending`, `google_news`, `json_api` (Lobsters, DEV)
- [ ] `pipeline/canonicalize.ts` (pure) + shortener resolution (≤3 redirects) — heavy unit tests
- [ ] `jobs/ingest.ts`: due-source selection (60 min cadence 00:00–07:00 IST), per-source run → `source_runs`, conditional-GET validators, upsert by `canonical_url` with aggregator→publisher precedence and engagement merge, 5 failures → auto-disable, per-source daily caps (AWS What's New ≤8/day, HF/GitHub top 10/day)
- [ ] `scripts/sources-check.ts` (OK/FAIL/SKIP + item counts), `scripts/ingest-once.ts`
- [ ] Verify live: ≥80 % sources return items, ≥300 articles stored → commit

## Phase 3 — Pipeline + LLM layer

- [ ] `llm/types.ts` `LLMProvider` (generateJson, generateText, streamText, embed)
- [ ] `llm/gemini.ts` (`@google/genai`), `llm/mock.ts` (tests/e2e)
- [ ] `llm/client.ts`: provider selection, daily + per-feature caps (`llm_usage`, `settings`), backoff on 429/5xx (≤3 tries), JSON → zod → one retry, `LLMUnavailableError` for fallbacks
- [ ] `pipeline/extract.ts` (Readability + jsdom, robots, paywall detection, 20 k cap, never via Google/Bluesky/HN)
- [ ] `pipeline/embed.ts` (batched; null on failure)
- [ ] `pipeline/lexical.ts` (stopwords, tokens, Jaccard, heuristic entities, alias map)
- [ ] `pipeline/cluster.ts` (URL match → semantic/lexical rules → centroid/source_count/content_version/representative)
- [ ] `pipeline/classify.ts` (20/call, zod, retry once, defer batch on failure, entity canonicalization)
- [ ] `scripts/calibrate-clusters.ts`; fixtures-based clustering tests
- [ ] Verify live: 10 biggest clusters look right; thresholds tuned → CLAUDE.md → commit

## Phase 4 — Ranking

- [ ] `ranking/hot.ts` (SPEC §6.1, weights from `settings`), `ranking/why-hot.ts` (§6.2), percentile `hot_display`
- [ ] `jobs/engagement.ts` (HN, Bluesky, GitHub, HF refresh; `hot_components.history` ≤12 points)
- [ ] `jobs/rank.ts` (+ breaking-push hook, quiet hours, ≤2/day)
- [ ] Unit tests: monotonic in sources, decays with age, penalties, chips
- [ ] Verify live: printed top 10 is sensible → commit

## Phase 5 — Web feed

- [ ] Tailwind v4 + shadcn/ui primitives, "newsroom terminal" theme (dark-first, light mode, electric-orange accent), fonts
- [ ] Core read models: feed query (category/window/sort/cursor/q/entity), story detail, related (centroid kNN)
- [ ] `/` (header, Top 5 strip, sticky category tabs, window + sort, infinite feed), StoryCard, `/story/[id]`, `/about`
- [ ] Skeletons, empty + error states, keyboard shortcuts (j/k/s/w and /), reduced motion, AA contrast
- [ ] API: `GET /api/feed`, `GET /api/story/[id]`, `GET /api/top5`, consistent `{error:{code,message}}`
- [ ] Verify: mobile Lighthouse ≥90 perf + a11y on `/` → commit

## Phase 6 — Summaries, Top 5, sharing

- [ ] `llm/bedrock.ts` (Converse), `llm/openai.ts`; `LLM_PROVIDER` switch
- [ ] Summaries: modes tldr/simple/why/terms/whatsapp, prompts, zod, cache-first by `(cluster, mode, content_version)`, extractive fallback, pre-generation
- [ ] Share picker (§6.3): candidates, batched LLM rubric, `share_score`, constraints, stability, `top_picks`
- [ ] `whatsapp/` formatters (story, digest ≤1500 chars, escaping) + snapshot/length tests; wa.me + `navigator.share`
- [ ] Nickname sheet (device_id), "Posted it to the group?" flow → `shares`
- [ ] Postgres fixed-window rate limiter; summary/react/chat limits
- [ ] Verify: open site → WhatsApp with formatted message in ≤3 taps → commit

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
├─ e2e/                              Playwright smoke tests (LLM mocked)
├─ docs/                             screenshots, architecture.md (Mermaid)
├─ docker-compose.yml
└─ CLAUDE.md  PLAN.md  README.md  SPEC.md  .env.example
```

---

## Assumptions (decided instead of asking)

Toolchain (checked against npm on 2026-12-03)

1. **TypeScript 6.0.x, not 7.x.** TS 7 (native port) is `latest`, but `typescript-eslint` and `eslint-config-next` peer-require `typescript <6.1`.
2. **ESLint 9.39.x, not 10.** `eslint-plugin-react`, `-import` and `-jsx-a11y` (pulled in by `eslint-config-next`) only support ESLint ≤9.
3. **Drizzle ORM 0.45 (stable) + drizzle-kit 0.31**, not the 1.0 release candidate.
4. **pnpm 12**, pinned via `packageManager`; installed with `npm i -g pnpm` (Node lives in Program Files, so corepack shims would need admin).
5. `packages/core` ships TypeScript source (no build step); Next.js uses `transpilePackages`, Lambdas are bundled by esbuild, scripts run with `tsx`.
6. The spec's `packages/core/{db,sources,pipeline,ranking,llm,whatsapp,util}` are kept exactly; extra domain folders (`feed`, `summaries`, `group`, `digest`, `quiz`, `push`, `admin`, `jobs`) hold logic that both the web app and Lambdas call, so handlers stay thin.

Data model 7. `sources.id` is an integer identity (so `clusters.source_ids int[]` works as specced); the config's string `id` is stored as `sources.slug` (unique). 8. `clusters.id` is UUID (because `digests.cluster_ids uuid[]`); other tables use bigint identity ids. 9. Extra columns beyond §4, each needed by a spec rule: `clusters.version_source_count` (to know when ≥3 new sources joined), `clusters.classified_at` + `classify_attempts` (to find unclassified clusters / defer failed batches), `clusters.search_text` + generated `search_tsv` (GIN full-text over cluster title + member titles + entities), `clusters.peak_hot_score` (quiz picks the week's top clusters by peak hot score), `articles.hn_item_id` / `bsky_post_uris` inside `engagement` (engagement refresh needs them), `sources.disabled_reason`. 10. A source's "join time" for momentum is `least(fetched_at, published_at)`, so a first backfill run doesn't make every cluster look like it's rising. 11. When the same canonical URL arrives from an aggregator (HN, Lobsters, DEV, Bluesky, Google News) and a publisher, it is one article row: the publisher's metadata and source win, and engagement is merged. Aggregators therefore add engagement, not coverage.

Sources 12. Weights not given in the spec: HN 0.9, Bluesky 0.6, HF Papers 1.0, GitHub Trending 0.9. 13. Default `fetchEveryMinutes`: 20 for news feeds and HN; 60 for lab blogs, scrape_list, HF Papers, GitHub Trending; 30 for Google News; the dispatcher forces ≥60 between 00:00–07:00 IST. 14. Bluesky, when credentials are missing, reports `SKIP` (not a failure, never auto-disabled). 15. Google News redirect links are resolved only by decoding the link payload locally (no calls to Google's internal endpoints); otherwise the Google link is kept and the item clusters by title only. Text is never extracted through Google. 16. robots.txt follows RFC 9309: 4xx → allowed, 5xx/unreachable → disallowed; cached 24 h in memory per process.

LLM 17. Without an LLM key the app still works: lexical clustering, source default category, heuristic entities, extractive summaries, share picker on hot score only. Every AI feature degrades rather than fails. 18. Zod 4's built-in `z.toJSONSchema` produces the JSON schema sent to providers; responses are still zod-validated.

Infra 19. Lambdas are bundled by our own esbuild script (pnpm `workspace:` deps break SAM's npm-based esbuild builder); `sam deploy` ships the bundles. 20. Local Postgres is `pgvector/pgvector:pg17` (Neon's default major); production is Neon via the pooled URL. 21. Secrets: `.env.local` at the repo root for every package (Next loads it via `@next/env` from the root); SSM `/techpulse/prod/*` in AWS.
