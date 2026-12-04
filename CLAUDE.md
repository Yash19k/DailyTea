# CLAUDE.md — DailyTea

AI & tech news radar for a WhatsApp group: ingest → dedupe/cluster → rank (why-hot) →
summarize → Top 5 → one-tap WhatsApp share. Requirements: [SPEC.md](SPEC.md). Plan +
assumptions: [PLAN.md](PLAN.md).

## Stack (versions checked 2026-12-03)

- **pnpm 12** workspaces, `nodeLinker: hoisted` (flat `node_modules`: the Lambda builds copy real package folders). Node ≥24 locally.
- **TypeScript 6.0.x** strict (`verbatimModuleSyntax`, `noUncheckedIndexedAccess`). NOT TS 7.
- **Next.js 15.5.x** App Router (`output: 'standalone'` for Lambda), Tailwind v4 (hand-rolled components, no shadcn/ui), TanStack Query.
- **Postgres 18 + pgvector 0.8.7** (local Docker `pgvector/pgvector:pg18` on port **5433**), **Drizzle ORM 0.45** + drizzle-kit 0.31.
- **LLM**: `LLMProvider` interface; Gemini default (`@google/genai` 3.x), Bedrock (Converse), OpenAI. Zod 4 for every schema.
- **AWS (ap-south-1)**: jobs on Lambda `nodejs26.x` arm64 (SAM CLI ≥1.173), EventBridge Scheduler `ScheduleV2` (Asia/Kolkata), SQS; web on Lambda + Lambda Web Adapter (layer v29) behind its function URL (CloudFront optional); config in SSM `/dailytea/prod/*`.
- **Production DB: Neon** free plan (Postgres 18, pgvector 0.8.7) in Singapore `aws-ap-southeast-1` (no Mumbai region), outside AWS. RDS was dropped on 2026-12-04.
- **Tests**: Vitest 5 (unit), Playwright (e2e). **Lint**: ESLint 9 flat config + typescript-eslint + eslint-config-next 16.

## Layout

```
apps/web/            Next.js site + API route handlers (thin: validate → call core → respond)
  lib/               request.ts (readJson, requester, clientIp, forStory), device.ts (device id, nickname), client-api.ts,
                     auth.ts (ADMIN_TOKEN / BOT_TOKEN, admin session cookie), push-client.ts, admin-jobs.ts
  public/sw.js       hand-written service worker: push + offline feed (registered in production builds only)
  middleware.ts      403 unless CloudFront's x-origin-verify secret matches (only when ORIGIN_VERIFY_SECRET is set)
  e2e/               Playwright specs + seed (.mts), run against TEST_DATABASE_URL
packages/core/       ALL domain logic, framework-free, consumed as TS source (no build step)
  env.ts             zod-validated env (getEnv / requireEnv); empty "KEY=" means unset
  shared/            client-safe constants/types/time/format (no Node imports!)
  db/                schema.ts, client.ts (pg | neon; RDS TLS via rds-ca.ts), stale.ts (probes idle clients), migrator.ts, migrations/
  aws/               loadSsmEnv (SSM → process.env at cold start); import only where needed (not in barrels)
  sources/ pipeline/ ranking/ llm/ whatsapp/ util/   (SPEC §2 layout)
  feed/ summaries/ group/ digest/ quiz/ chat/ trends/ push/ jobs/   feature services shared by web + Lambdas
  admin/             /admin services (sources health, weight preview, LLM usage, job log, run-now, bot status)
  settings/          admin-editable settings (llm_caps, topic_boosts): stored overrides merged over defaults
  test/              DB test helpers (resetDb, row fixtures) for *.int.test.ts
services/jobs/       SAM app: thin Lambda handlers (src/index.ts) + template.yaml + build.mjs (esbuild, jsdom copied)
services/web/        packages apps/web for Lambda (build.mjs → dist/: standalone + start.mjs + run.sh) + CloudFront template
infra/base.yaml      artifacts bucket, dailytea-alerts SNS topic, $5 budget (plain CloudFormation; the DB is Neon)
services/wa-bot/     OPTIONAL WhatsApp bot (Baileys 7, Docker, off by default): its own npm package + lockfile,
                     outside the pnpm workspace; talks to the site only through /api/digest + /api/bot/*
scripts/             CLI scripts (tsx); import "./_env" first
docs/                architecture.md (Mermaid) + screenshots/ used by README.md
```

Imports: `@dailytea/core/<folder>` resolves to `<folder>/index.ts` (package.json `exports: "./*"`),
`@dailytea/core/env` to env.ts. Client components may only import `@dailytea/core/shared`.

## Commands (run from repo root)

| What                                    | Command                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Install                                 | `pnpm install`                                                                                 |
| Local DB up / down                      | `pnpm db:up` / `pnpm db:down`                                                                  |
| Migrate (fresh or existing DB)          | `pnpm db:migrate`                                                                              |
| New migration after schema change       | `pnpm db:generate` (then commit `packages/core/db/migrations`)                                 |
| Wipe local DB + re-migrate              | `pnpm db:reset` (refuses non-localhost)                                                        |
| Web dev server                          | `pnpm dev` → http://localhost:3000                                                             |
| Typecheck / lint / unit tests           | `pnpm typecheck` / `pnpm lint` / `pnpm test` (all three: `pnpm check`)                         |
| DB integration tests (DB up)            | `pnpm test:int` (local `TEST_DATABASE_URL` only; truncates tables)                             |
| E2E (Playwright, LLM mocked)            | `pnpm test:e2e` (DB up; builds `.next`, serves :3100, seeds `TEST_DATABASE_URL`)               |
| Seed sources into DB                    | `pnpm seed` (`--sync` to update url/type/config of existing)                                   |
| Check every source live                 | `pnpm sources:check`                                                                           |
| Full local ingest + report              | `pnpm ingest:once`                                                                             |
| Inspect cluster thresholds              | `pnpm calibrate:clusters` (`--lexical`; `--recluster` redoes the local DB)                     |
| Run any job locally                     | `pnpm job <name>` (no name lists the jobs)                                                     |
| Pick the Top 5 + pre-generate summaries | `pnpm job share-picker` (one batched LLM call; summaries cached)                               |
| Re-rank + print top 10 (no fetch)       | `pnpm report:hot` (`--engagement` refreshes counts first; `--merge-all` merge-checks all 72 h) |
| Generate tokens / VAPID keys            | `pnpm gen:tokens --write` / `pnpm gen:vapid --write` (into `.env.local`)                       |
| Deploy to AWS (order: base, web, jobs)  | `pnpm deploy:base` / `pnpm deploy:web` / `pnpm deploy:jobs` (local AWS CLI login)              |
| Production config → SSM                 | `pnpm aws:secrets` (prints names only; generated tokens are kept once created)                 |
| Run against production                  | `pnpm prod migrate` / `prod seed` / `prod job <name>` / `prod status [hours]`                  |
| Neon compute used this month            | `pnpm neon:usage` (`NEON_API_KEY` + `NEON_PROJECT_ID` in `.env.local`)                         |
| Job health (local DB)                   | `pnpm jobs:status [hours]` (runs, failures, last error per job)                                |
| Tail a Lambda's logs                    | `pnpm logs:<fn>` (web, ingest-dispatch, ingest-worker, process-worker, rank, …)                |
| WhatsApp bot (optional): install, check | `pnpm wa-bot:install` / `pnpm wa-bot:check` (npm; typecheck + unit tests, no WhatsApp)         |
| Link the bot, list group JIDs           | `pnpm wa-bot:groups` (Docker; prints a QR; never while the bot runs)                           |

## Conventions

- Handlers (Lambda + Next route handlers) stay thin; logic lives in `packages/core`.
- Every API error is `{ error: { code, message } }`; throw `AppError` subclasses from core.
- Times are stored UTC (`timestamptz`); convert to IST only in UI/schedules (`shared/time.ts`).
- Raw SQL via drizzle `sql` returns pg types: cast counts with `::int`, ids with `::text` when needed.
- Logging: `getLogger('module')` inside functions (the root logger is swappable; don't create children at module top level).
- Never serve `articles.content_text`; UI shows headline, outlet, ≤30-word excerpt, AI summaries, link to original. The one exception is the summary fallback (SPEC §7.2 "Quick excerpt": the lead 3 sentences, ≤ 75 words).
- Pictures: a card shows a covering outlet's own thumbnail (`cards.ts` `USABLE_IMAGE`: https only, no SVG/GIF/logo-like files), loaded straight from the outlet by `StoryImage` with `referrerPolicy="no-referrer"`, credited on the story page, with a category-colour tile as fallback. Never proxy them: keep `next/image` without `remotePatterns`, or it becomes an open proxy. Outlet icons still come only through `/api/favicon` (known outlet domains only).
- Feed filters live in the URL (`parseFeedFilters` / `feedFiltersToQuery` in `shared/feed.ts`); on `/` client components change them with `history.pushState` (`FilterLink`), so every view stays linkable.
- Every LLM call goes through `llm/client.ts` (caps, usage, backoff, zod) and must have a fallback.
- LLM calls happen in jobs or after a user's tap, never on a page view: the story page only shows cached summaries. Summaries go through `summaries/service.ts` (cache-first; smart model → fast model → excerpt).
- POST bodies go through `readJson` (`apps/web/lib/request.ts`): 415 unless `application/json`, which is the CSRF defence. Identity is `requester(req)` (device id + nickname headers, cookie fallback); limits use `enforceRateLimit` from `@dailytea/core/group`.
- Share messages are built in the browser inside the tap (`shared/whatsapp.ts`), never fetched first: `navigator.share` / `window.open` need the user gesture.
- Tests never call real LLMs: both Vitest configs force `LLM_PROVIDER=mock` / `EMBEDDING_PROVIDER=mock`. Swap providers with `setLLMProvidersForTesting`, script replies with `setMockResponder(feature, fn)`.
- Tests live next to code as `*.test.ts`; DB integration tests are `*.int.test.ts` and use `TEST_DATABASE_URL` (`test/db.ts#resetDb` between tests). Parser tests use small synthetic fixtures, never saved copies of real pages.
- Phase gate: `pnpm check` + `pnpm test:int` + a live run (`pnpm sources:check` / `pnpm ingest:once`) before committing; `pnpm test:e2e` too after web changes.
- Outbound HTTP only through `util/http.ts` (honest `DailyTeaBot` UA, per-host limit, retries). Never spoof a User-Agent or work around a site's 403/429 — disable the source and document it instead.
- Commits: clear imperative messages; no AI attribution lines.

## Gotchas

- **TS 7 / ESLint 10 are `latest` on npm but unusable here**: typescript-eslint + eslint-config-next need TS <6.1; eslint-plugin-react/import/jsx-a11y need ESLint ≤9.
- **TS 6 defaults**: `types` must be listed explicitly; side-effect imports are checked (`apps/web/global.d.ts` declares `*.css`).
- **pnpm 12** errors on unapproved dependency build scripts (`allowBuilds` in pnpm-workspace.yaml) and refuses packages younger than its minimum release age (it auto-adds `minimumReleaseAgeExclude` entries).
- **Root `.env.local`**: Next only reads env files from `apps/web`, and `@next/env` caches its first load — `next.config.ts` loads the root files with `process.loadEnvFile` instead.
- **Empty env values**: `.env` lines like `KEY=` produce `''`; use `||` not `??` when reading `process.env` directly (env.ts already strips empties).
- **Local Postgres port is 5433** (5432 is commonly taken). Postgres 18 images mount the volume at `/var/lib/postgresql`. Compose pins `container_name: dailytea-db`, so a second checkout on the same machine can't `pnpm db:up`: point its `.env.local` at another database in that container.
- **Migrations need a direct connection** (`DATABASE_URL_UNPOOLED`); pooled PgBouncer URLs (Neon `-pooler`, Supabase 6543) break DDL sessions.
- **AWS Free plan account**: a failed `CREATE` leaves the stack in `ROLLBACK_COMPLETE`, which must be deleted before deploying again. (RDS, dropped on 2026-12-04, cost ~$21/month from the credits and rejected backup retention > 1 day.)
- **Neon free plan**: 100 CU-hours a month per project; the compute (fixed at 0.25 CU) suspends after 5 idle minutes (not configurable on Free) and wakes on the next query. Only running queries keep it awake: an idle open connection doesn't, `idle in transaction` does. That is why the jobs run in bursts (every 30 min 07:00–23:59 IST, every 2 h at night) instead of minutes apart: a schedule that wakes it more often can exhaust the month, after which Neon suspends the database until the 1st. Check with `pnpm neon:usage` after changing a schedule.
- **A thawed Lambda can hold sockets Neon closed while it slept**: `db/stale.ts` wraps `pool.connect` (used by `pool.query` and transactions) and probes a client idle ≥ 60 s with `select 1`, replacing a dead one. Both pools are guarded; `stale.int.test.ts` reproduces the frozen container (paused socket + `pg_terminate_backend`). Keep it while the database can sleep.
- **Neon URLs**: production gets `DATABASE_URL` from `PROD_DATABASE_URL` (the `-pooler` host) and `DATABASE_URL_UNPOOLED` from `PROD_DATABASE_URL_UNPOOLED` (direct host, for `pnpm prod migrate`) in `.env.local`, via `pnpm aws:secrets`. `*.neon.tech` hosts use the serverless driver (WebSocket Pool).
- **RDS TLS** (if RDS comes back): node-postgres lets `sslmode` in the URL override the `ssl` option, so `connectionOptions()` strips it for `*.rds.amazonaws.com` and verifies against the bundled ap-south-1 roots (`db/rds-ca.ts`); never add `sslmode` to the RDS URL.
- **An RDS public address looks like an idle Elastic IP**: `aws ec2 describe-addresses` lists it with no `InstanceId`, attached to the `RDSNetworkInterface` and marked `ServiceManaged: rds`. Never release one while its database exists. To find a really idle address, look for Cost Explorer's `PublicIPv4:IdleAddress` usage type.
- **Function URL behind CloudFront**: never forward the viewer's `Host` (the URL answers only to its own host): use AllViewerExceptHostHeader. Lambda OAC is unusable here (POST bodies need an `x-amz-content-sha256` header browsers don't send), hence the origin secret + `middleware.ts`.
- **Lambda Web Adapter**: `run.sh` is the handler and must have LF endings (build.mjs writes it; SAM zips it 0755 on Windows); readiness is a TCP check so a DB outage doesn't fail cold starts. Next standalone listens on `PORT=8080`, `HOSTNAME=127.0.0.1`.
- **SAM CLI isn't on the Git Bash PATH** here: the deploy script falls back to `C:\Program Files\Amazon\AWSSAMCLI\bin\sam.cmd`.
- **Spawning pnpm/sam from scripts**: they are `.cmd` files on Windows (a shell is needed), and Node ≥ 24 deprecates an argument array with `shell: true` (DEP0190). Use `spawnCommand()` from `scripts/_aws.ts`, which builds one quoted command line on Windows.
- **SSM values reach a function only when a new container starts**, and SAM names code uploads by a content hash: redeploying unchanged code restarts nothing. Deploys pass `ConfigVersion` (a hash of the SSM parameters' names and versions) into each function's environment as `CONFIG_VERSION`, so after `pnpm aws:secrets` changed a value, `pnpm deploy:web` + `pnpm deploy:jobs` apply it.
- **Bedrock on this account**: the Nova Lite/Micro quotas are 0 (AWS Free plan), so every call is `ThrottlingException: Too many tokens per day`, and the templates grant no `bedrock:InvokeModel*`. Gemini is the provider in production.
- **CloudWatch bills a metric-math alarm per metric in its expression**: the jobs stack's 3 alarms are 14 alarm metrics (10 free). Adding a function to an alarm adds $0.10/month.
- **`pnpm prod …` never reads `.env.local`** (`DAILYTEA_PROD=1` makes `_env.ts` skip it), so a local `DATABASE_URL_UNPOOLED` can't redirect a production migration.
- **Gemini**: `gemini-2.5-flash`/`-pro` were shut down 2026-12-01; 3.6+/3.5-Lite reject `temperature`/`top_p`/`top_k` on newer models — don't send them. `gemini-embedding-2` has no `taskType` (prefix the text instead) and returns ONE aggregated vector if you pass several strings as `contents` — wrap each text in its own Content object. Free-tier limits are only visible in the AI Studio dashboard.
- **OpenAI**: `gpt-5-nano`/`gpt-5-mini` shut down 2026-12-11; defaults are `gpt-6-luna` / `gpt-6.1-terra`.
- **Bedrock from ap-south-1**: Nova models need an inference profile (`apac.amazon.nova-lite-v1:0`); no Bedrock embedding model offers 768 dims, so Bedrock-only setups cluster lexically unless `EMBEDDING_PROVIDER=gemini|openai`.
- **Lambda Node 24+ removed callback handlers** — handlers must be `async`.
- **Lambda starts Node with `--no-experimental-require-module`**: jsdom 31 → `html-encoding-sniffer` `require()`s the ESM-only `@exodus/bytes` (`ERR_REQUIRE_ESM`). The jobs template sets `NODE_OPTIONS: --experimental-require-module` (AWS's documented override); keep it while jsdom is bundled.
- **CloudFront is blocked on this account** until AWS Support verifies it: the site is the function URL (`CLIENT_IP_SOURCE=function-url`). After verification: `ENABLE_CDN=true pnpm deploy:web`.
- **A function URL passes the client's `X-Forwarded-For` through untouched** (forgeable, verified on production): the real address is `requestContext.http.sourceIp`, which Lambda Web Adapter forwards as the JSON header `x-amzn-request-context` (it overwrites a client-sent copy). `clientIp()` reads only that in `function-url` mode.
- **No dynamic `import()` of a core module inside `packages/core`**: with core's `"sideEffects": false`, esbuild wraps a module that is both statically and dynamically imported in a lazy `__esm` initializer that the entry never runs (`JOBS` was `undefined`, so every scheduled Lambda crashed). Pass the dependency in from the app instead (`triggerAdminAction`'s `runLocal`). `services/jobs/build.mjs` smoke-tests the bundle (imports it and runs `scheduled` with an unknown job name) and fails the build otherwise.
- **Gemini structured output rejects nested array length limits** (400 "too many states for serving", e.g. `questions.max(12)` of `options.length(4)`): `llm/json.ts` drops `minItems`/`maxItems` from an array whose items carry their own; zod still checks every limit (`json.test.ts` covers every reply schema).
- **Git Bash rewrites `/dailytea/...` arguments into Windows paths**: prefix AWS CLI calls that take SSM names with `MSYS_NO_PATHCONV=1`.
- **Admin run-now on AWS** invokes `dailytea-admin-run` asynchronously (`ADMIN_RUN_FUNCTION`, set by the web template); a new admin job must be added to `ADMIN_ACTIONS` in `core/admin/jobs.ts`, which is also the function's allowlist. Background work after a response is lost in a Lambda, so `triggerAdminAction` refuses to run locally there.
- **robots.txt is checked for crawled pages only** (scrape_list, GitHub Trending, article extraction); feeds/JSON APIs are feed-reader traffic (PLAN assumption 20).
- **cheerio `.text()` glues sibling text** ("Oct 26, 2026Anthropic…"), which breaks `\b` in regexes — use `spacedText()` from `sources/fetchers/scrape-list.ts`.
- **apps/web Vitest can't load `.tsx`** (no JSX transform there): keep testable constants in plain `.ts` (e.g. `lib/brand-mark.ts` beside `brand.tsx`).
- **Vite config files**: import with explicit extensions or not at all (`configLoader: 'native'` warns on extensionless TS imports; `allowImportingTsExtensions` is off).
- **`tsx -e` / scratch `.ts` files outside a `"type": "module"` package run as CJS** — top-level `await` fails with a TransformError; use `.mts`.
- **`db.execute<T>` needs `T` to be a `type` alias**: an `interface` fails the `Record<string, unknown>` constraint (TS2344).
- **Drizzle column refs in raw subqueries**: in a single-table `db.select()`, `${table.col}` inside a `sql` subquery renders unqualified (`"id"`) and binds to the subquery's own table. Use `db.execute(sql…)` with explicit aliases for correlated subqueries.
- **pgvector ≥ 0.8** is required: clustering runs `set local hnsw.iterative_scan = relaxed_order` so filtered HNSW queries still return k rows. Neon ships 0.8.7 (check after upgrades with `pnpm prod status`).
- **Gemini free tier, embeddings: 100 texts/min per model**, and each text in a batch counts as one request (quota id `EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier`; the 429 body carries `RetryInfo.retryDelay`). `llm/client.ts` paces batches to `EMBED_TEXTS_PER_MINUTE` and waits out short retry delays; a cold ingest of ~700 articles takes ~7 min to embed.
- **Drizzle `sql` + JS arrays**: an array interpolated into a `sql` template becomes a parameter list (`$1, $2`), not a Postgres array. Pass `JSON.stringify(arr)` and read it with `jsonb_array_elements_text(${json}::jsonb)`.
- **`@google/genai` retries only if `retryOptions` is passed** — we don't; `llm/client.ts` owns retries, cooldowns and usage accounting.
- **Porter stems ≠ Postgres `english` stems** ("release" → `releas` vs `relea`): send unstemmed words (`titleWords`) to `to_tsquery`; use stems (`titleTokens`) only for Jaccard.
- **Readability always returns _something_** (page chrome like "Menu" for empty pages): `extract.ts` treats < 140 chars as `failed`, < 600 as `paywalled`.
- **`loading.tsx` makes every page below it stream**, and a streamed page keeps status 200: `notFound()` answered 200 and `permanentRedirect()` could not send a 308. It lives only in `app/(home)/`; story and about pages render whole.
- **Playwright files are `.mts`**: `apps/web` is not `"type": "module"`, so Playwright would load a `.ts` config or spec as CJS, and core's `import.meta` (`db/migrator.ts`) fails to compile there. Import e2e siblings as `./x.mjs`. Global setup must restore any env it changes: workers inherit `process.env` and re-run the config's DB guard.
- **Playwright drives the installed Chrome** (`channel: 'chrome'`, no browser download); `PW_CHANNEL=` switches to Playwright's bundled Chromium.
- **Push needs a persistent browser profile**: `browser.newContext()` is off-the-record, where Chrome refuses push subscriptions ("Registration failed - permission denied"). Use `chromium.launchPersistentContext(dir, { channel: 'chrome', permissions: ['notifications'] })`; headless works.
- **`next build` skips ESLint** (`eslint.ignoreDuringBuilds`): the Next plugin can't find the root flat config, and root `pnpm lint` covers `apps/web`.
- **Windows: stopping a background `pnpm start` leaves its `node` child listening.** Kill the PID from `netstat -ano | grep ":3000 "`. Stop any `next start` before `pnpm test:e2e`, which rebuilds `.next`.

- **Gemini smart model on the free tier**: `gemini-3.8-flash` answered 503 "high demand" for hours on 2026-12-03 and has a small free daily request quota (~20; failed calls count). Summaries then come from `LLM_MODEL_FAST`; a model that keeps answering 5xx pauses 2 → 30 min (`llm/client.ts`).
- **OpenAI SDK errors don't set `name`**: classify by class or `status`. Connection, timeout and abort errors are `APIError`s whose `status` is `undefined` (`toOpenAIError` in `llm/openai.ts`).
- **Horizontal scrollers need `relative`**: an `overflow-x-auto` box doesn't clip absolutely positioned children (Tailwind's `sr-only`) unless it is positioned. Escaped text widened the page to ~1,200 px, and Chrome on Android then grew the layout viewport on scroll (`e2e/feed.spec.mts` guards it).
- **Next.js route and page files may only export Next's own names** (`GET`, `default`, `metadata`, `size`…): a helper exported from `route.tsx` fails the build ("not a valid Route export field"). Put helpers in `lib/`.
- **`next/og` (Satori)**: every `div` with more than one child needs `display: flex`, and emoji would make it fetch a font at render time: keep OG images and icons emoji-free.
- **Service worker**: `public/sw.js` registers only in production builds; bump its `VERSION` to drop old caches (v2 since the 2026-12-04 redesign). Playwright runs with `serviceWorkers: 'block'`, so cached responses never hide what the server sends.
- **`react-hooks/set-state-in-effect`** (eslint-config-next 16) rejects `setState` in an effect body: read browser storage with `useSyncExternalStore` (see `lib/reaction-memory.ts`).
- **Playwright**: `fill()` refuses `input[type=range]` (focus it and press `End`/arrow keys), and Next's route announcer is a `role="alert"` too, so scope `getByRole('alert')` to the form.
- **E2E waits for hydration**: `gotoReady()` (`e2e/helpers.mts`) waits for `html[data-hydrated="true"]` (set in `providers.tsx`); before that, key and share handlers aren't attached. On Windows, `navigator.clipboard.readText()` returns CRLF line endings.
- **The WhatsApp bot is not a pnpm workspace package** (`'!services/wa-bot'` in pnpm-workspace.yaml): use `npm --prefix services/wa-bot …`, never `pnpm add` there. Its `.npmrc` skips peer dependencies (Baileys' `sharp`; the bot sends text only) and install scripts, so Vitest's required peer `vite` is a devDependency of its own: without it the bot's Vitest borrowed the root's Vite. Root `pnpm check` lints its files but doesn't typecheck or test them: run `pnpm wa-bot:check` after bot changes.
- **Vitest under Git Bash (`d:\…` cwd) with a package's own nested Vitest**: the runner loads from `d:\…` and the tests' `import 'vitest'` from `D:\…`, so every suite fails with "Cannot read properties of undefined (reading 'config')". The bot's `npm test` starts Vitest through `scripts/vitest.mjs` (`realpathSync.native`). The monorepo's hoisted Vitest is not affected.
- **Baileys 7**: it no longer prints the QR (the bot renders `connection.update`'s `qr` with qrcode-terminal). "QR refs attempts ended" closes with 408, the same code as `connectionLost`: tell them apart with `creds.registered`. `shouldIgnoreJid` drops _and NACKs_ stanzas (group receipts included), so only status broadcasts and newsletters are ignored. `fetchLatestBaileysVersion` reads the current WhatsApp Web version; WhatsApp refuses outdated clients.
- **Node as PID 1 in Docker ignores SIGTERM unless it installs a handler**: the bot installs one in every mode (idle included) before connecting, and compose sets `init: true`; `docker compose down` then takes ~1 s instead of the 15 s kill timeout.
- **Editing tools**: the Write tool turns `\uXXXX` in file content into the literal character (write `\u{…}` or `String.fromCodePoint` in source), and Python heredocs mangle `'\n'`: use the Edit tool for escapes. Python on this machine prints in cp1252 (set `PYTHONIOENCODING=utf-8`) and `write_text` writes CRLF (use `write_bytes(s.encode('utf-8'))`); very long heredocs can break the Bash tool, so put big edit scripts in a file.

## Source notes (verified live — see `pnpm sources:check`)

- YourStory: `https://yourstory.com/feed`. ET Tech: `https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms`.
- OpenAI's feed is ~1,400 items / 870 KB: capped by `maxAgeHours`. Mint wraps `pubDate` in CDATA.
- HF Daily Papers: `GET https://huggingface.co/api/daily_papers?date=YYYY-MM-DD&limit=100`; upvotes at `paper.upvotes`.
- **GitHub Trending**: robots.txt disallows `/*?since=*`; use `/trending`, `/trending/python`, `/trending/typescript` (daily by default).
- **VentureBeat AI**: 429 to our honest UA (2026-12-03) → seeded `enabled: false`; `pnpm sources:check --only venturebeat-ai` to re-test. Moneycontrol and Business Standard answer 403 the same way (2026-12-04, also seeded off).
- **Techmeme** (`config.aggregator`): titles read "Headline; more context (Author/Publication)" and links are Techmeme permalinks, so the RSS fetcher keeps the first clause, drops the credit, strips the excerpt's "Author / Publication:" opening and never extracts the page.
- **Entrackr**: `https://entrackr.com/rss` (`/feed` is 404). **Microsoft**: `blogs.microsoft.com/ai/feed/` is 410 Gone; the main blog feed is used. Guardian, CNBC and Bloomberg feeds carry no images (they come from the page's `og:image` at extraction).
- **Anthropic /news** (scrape_list): date is `<time>Oct 26, 2026</time>` (no `datetime`) in a header _sibling_ of the item link; category links (`/news/announcements`) match the item pattern but have no heading, so they're not items.
- **Meta AI /blog** (scrape_list): titles come from `aria-label="Read …"` or plain link text; ~10 posts server-rendered, newest often months old → `EMPTY` is normal.
- **Google News**: article ids are opaque (no decodable URL) — items keep the Google link with `noExtract`; publisher from `<source url>` (sometimes a mobile domain such as `m.economictimes.com`: `outletDomain()` maps it). Titles end in " - Publisher", occasionally twice ("… - GSMArena.com news - GSMArena.com").
- **Bluesky**: needs `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD` (app password, not the account password); otherwise `SKIP`. The app shows handles as `@name.bsky.social`, but login reads an identifier with `@` as an e-mail address (`InvalidEmail`): env.ts drops the `@`. The engagement refresh re-reads known posts with `getPosts` (25 per call).
- **HN engagement refresh**: one Algolia call per 50 known stories, `search?tags=story,(story_1,…,story_50)`. Comments carry their story's `story_<id>` tag too, so the leading `story` tag (AND) keeps the hits to the stories themselves. Firebase `/item/<id>.json` is the fallback.

## Tuned thresholds

- **Semantic** (2026-12-03, 730 live articles, `gemini-embedding-2`): `CLUSTER_HIGH` / `CLUSTER_LOW` = **0.92 / 0.86** (env defaults; the spec's 0.86 / 0.78 built 32-outlet mega-clusters). Unrelated tech headlines score 0.65–0.82, different stories of one type (breaches, funding rounds, papers) up to ~0.90, the same story ≥ 0.92. On top:
  - similarity to a cluster = min(centroid, closest member): averaged centroids drift towards "generic tech news";
  - the representative is the most central headline (+ 0.1 × source weight), not the heaviest source ("The Download: …" roundups were headlining);
  - entities assist a semantic-band match only with ≥ 1 shared headline word (two IBM posts on the HF blog matched at 0.861 on entities alone).
  - Result: 548 clusters (82 multi-article); biggest ones correct (OpenAI–Salesforce/Dots, Gemini 4 Live, Ergo, Anthropic encryption paper, Canada cyberattack, Premji fund, Soket AI). Known: sagas merge when every article shares the subject (the Huang scandal is one 26-outlet "hearing" cluster); "Gemini 4 builder projects" posts joined the Gemini 4 Live launch.
  - After changing the embedding model: `pnpm calibrate:clusters` (read the 0.80–0.95 pairs), set both in `.env.local`, `pnpm calibrate:clusters --recluster`, then `pnpm job classify` until it reports 0 (a recluster drops classifications).
- Lexical mode (2026-12-03, 689 live articles, `pnpm calibrate:clusters --lexical --recluster`): spec rules (Jaccard ≥ 0.5, or ≥ 0.35 with ≥ 2 shared entities) plus two guards (`LEXICAL.minSharedTokens` = 2; no entity conflict). Result: 636 clusters, 53 joins; every pair at Jaccard ≥ 0.55 shares a cluster, and the one pair at 0.50 kept apart is intentional ("Ask HN: Who is hiring?" vs "…wants to be hired?"). Biggest clusters correct: Huang hearing (6 outlets), Huang China chips (5), OpenAI Dots (4), Premji AI fund (4).
  - What the guards/normalization fixed: month/year/"Ask HN" tokens merging monthly HN threads; AWS "Announcing … Aurora PostgreSQL/MySQL (Preview)" template merges; `$1.5 Bn` vs `USD 1.5 billion` splitting one funding story.
  - Known lexical misses (embeddings should catch them): paraphrases below Jaccard 0.35 ("Soket AI launches EKA-1…" / "Soket AI raises $27M…"), syndicated rewrites ("Premji commits $1.5B to venture firm… - Bloomberg"). Known borderline merge: "age and post-quantum cryptography" + "OpenSSH Post-Quantum Cryptography".
  - Greedy clustering is order-dependent (ties go to the cluster with more outlets); the rank job's merge pass folds split stories back together (below).
- **Hot score** (2026-12-03, 660 live clusters, `pnpm report:hot --engagement --merge-all`): the SPEC §6.1 formula put fresh single-source HN posts on top (a lone article had a raw floor of ≈ 1.1, and `GRAVITY` 1.4 let "newest" beat "covered by 7 outlets"). Tuned (PLAN assumption 37): `raw = max(0, 1.2·ln(outlets) + 0.4·engagement + 0.4·(authority − 1) + 0.5·ln(1 + outlets joined in 2 h after the first))`, `GRAVITY` 0.8; weights in `settings.ranking_weights`. Since 2026-12-04 also `+ 0.6·(importance − 3)/2`, the classify call's 1–5 rating (PLAN assumption 124; unrated = 0).
  - Result: the top 10 opens with the two 6-outlet Jensen Huang stories (Capitol Hill hearing, chips in China), then big HN threads (NSA post-quantum advisory, WireGuard PQ, secret internal models). Keyless runs classify every HN item as Dev Tools, so off-topic threads ("Warren Buffett has died") rank until Gemini classification is on.
  - `hot_display` is the percentile among displayed clusters with a positive score (most single posts score 0).
- **Merge pass** (PLAN assumption 42): a whole-cluster merge needs the join rules in **both** directions, each scored from one cluster's headline article against the other cluster (centroid + closest member + titles). Never centroid vs centroid: it merged three separate data breaches. Wording-assisted matches also use both clusters' LLM entities as subjects for the conflict guard, so with an LLM they wait until both are classified.
  - Semantic run (2026-12-03, 551 clusters, `pnpm report:hot --engagement --merge-all`): 3 merges, all correct (Discovery Loop seed, two takes on Anthropic's encryption paper, Canada's AI-assisted cyberattack). Before the subject check, "Osaic Wealth data breach affects 3.3M" merged into "Proliance Surgeons data breach affects 1.69M" (5 shared title words, cos ≈ 0.88).
  - Lexical run (660 clusters): 1 merge (a Proliance/Omni data-breach story split in two, correct). Known miss: Bloomberg's "Watch Huang…" video stays apart (as a lone article it scores ≈ 0).
