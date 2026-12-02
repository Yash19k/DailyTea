# CLAUDE.md — TechPulse

AI & tech news radar for a WhatsApp group: ingest → dedupe/cluster → rank (why-hot) →
summarize → Top 5 → one-tap WhatsApp share. Requirements: [SPEC.md](SPEC.md). Plan +
assumptions: [PLAN.md](PLAN.md).

## Stack (versions checked 2026-12-03)

- **pnpm 12** workspaces, `nodeLinker: hoisted` (Amplify can't follow pnpm symlinks). Node ≥24 locally.
- **TypeScript 6.0.x** strict (`verbatimModuleSyntax`, `noUncheckedIndexedAccess`). NOT TS 7.
- **Next.js 15.5.x** App Router (classic Amplify Hosting supports SSR only up to Next 15), Tailwind v4, shadcn/ui, TanStack Query.
- **Postgres 18 + pgvector 0.8.7** (local Docker `pgvector/pgvector:pg18` on port **5433**), **Drizzle ORM 0.45** + drizzle-kit 0.31.
- **LLM**: `LLMProvider` interface; Gemini default (`@google/genai` 3.x), Bedrock (Converse), OpenAI. Zod 4 for every schema.
- **Jobs**: AWS Lambda `nodejs26.x` (needs SAM CLI ≥1.173), EventBridge Scheduler `ScheduleV2` (Asia/Kolkata), SQS. Region ap-south-1.
- **Tests**: Vitest 5 (unit), Playwright (e2e). **Lint**: ESLint 9 flat config + typescript-eslint + eslint-config-next 16.

## Layout

```
apps/web/            Next.js site + API route handlers (thin: validate → call core → respond)
packages/core/       ALL domain logic, framework-free, consumed as TS source (no build step)
  env.ts             zod-validated env (getEnv / requireEnv); empty "KEY=" means unset
  shared/            client-safe constants/types/time/format (no Node imports!)
  db/                schema.ts, client.ts (pg | neon), migrator.ts, migrations/
  sources/ pipeline/ ranking/ llm/ whatsapp/ util/   (SPEC §2 layout)
  feed/ summaries/ group/ digest/ quiz/ push/ admin/ jobs/   feature services shared by web + Lambdas
services/jobs/       SAM app: thin Lambda handlers + template.yaml
services/wa-bot/     OPTIONAL Baileys bot (off by default, phase 9 only)
scripts/             CLI scripts (tsx); import "./_env" first
```

Imports: `@techpulse/core/<folder>` resolves to `<folder>/index.ts` (package.json `exports: "./*"`),
`@techpulse/core/env` to env.ts. Client components may only import `@techpulse/core/shared`.

## Commands (run from repo root)

| What                              | Command                                                                |
| --------------------------------- | ---------------------------------------------------------------------- |
| Install                           | `pnpm install`                                                         |
| Local DB up / down                | `pnpm db:up` / `pnpm db:down`                                          |
| Migrate (fresh or existing DB)    | `pnpm db:migrate`                                                      |
| New migration after schema change | `pnpm db:generate` (then commit `packages/core/db/migrations`)         |
| Wipe local DB + re-migrate        | `pnpm db:reset` (refuses non-localhost)                                |
| Web dev server                    | `pnpm dev` → http://localhost:3000                                     |
| Typecheck / lint / unit tests     | `pnpm typecheck` / `pnpm lint` / `pnpm test` (all three: `pnpm check`) |
| E2E (Playwright, LLM mocked)      | `pnpm test:e2e`                                                        |
| Seed sources into DB              | `pnpm seed` (`--sync` to update url/type/config of existing)           |
| Check every source live           | `pnpm sources:check`                                                   |
| Full local ingest + report        | `pnpm ingest:once`                                                     |
| Inspect cluster thresholds        | `pnpm calibrate:clusters`                                              |
| Run any job locally               | `pnpm job <name>`                                                      |
| Generate tokens / VAPID keys      | `pnpm gen:tokens` / `pnpm gen:vapid`                                   |
| Deploy jobs (SAM) / web (Amplify) | `pnpm deploy:jobs` / `pnpm deploy:web`                                 |

## Conventions

- Handlers (Lambda + Next route handlers) stay thin; logic lives in `packages/core`.
- Every API error is `{ error: { code, message } }`; throw `AppError` subclasses from core.
- Times are stored UTC (`timestamptz`); convert to IST only in UI/schedules (`shared/time.ts`).
- Raw SQL via drizzle `sql` returns pg types: cast counts with `::int`, ids with `::text` when needed.
- Logging: `getLogger('module')` inside functions (the root logger is swappable; don't create children at module top level).
- Never serve `articles.content_text`; UI shows headline, outlet, ≤30-word excerpt, AI summaries, link to original.
- Every LLM call goes through `llm/client.ts` (caps, usage, backoff, zod) and must have a fallback.
- Tests live next to code as `*.test.ts`; DB integration tests are `*.int.test.ts` and use `TEST_DATABASE_URL`.
- Commits: clear imperative messages; no AI attribution lines.

## Gotchas

- **TS 7 / ESLint 10 are `latest` on npm but unusable here**: typescript-eslint + eslint-config-next need TS <6.1; eslint-plugin-react/import/jsx-a11y need ESLint ≤9.
- **TS 6 defaults**: `types` must be listed explicitly; side-effect imports are checked (`apps/web/global.d.ts` declares `*.css`).
- **pnpm 12** errors on unapproved dependency build scripts (`allowBuilds` in pnpm-workspace.yaml) and refuses packages younger than its minimum release age (it auto-adds `minimumReleaseAgeExclude` entries).
- **Root `.env.local`**: Next only reads env files from `apps/web`, and `@next/env` caches its first load — `next.config.ts` loads the root files with `process.loadEnvFile` instead.
- **Empty env values**: `.env` lines like `KEY=` produce `''`; use `||` not `??` when reading `process.env` directly (env.ts already strips empties).
- **Local Postgres port is 5433** (5432 is commonly taken). Postgres 18 images mount the volume at `/var/lib/postgresql`.
- **Migrations need a direct connection** (`DATABASE_URL_UNPOOLED`); pooled PgBouncer URLs (Neon `-pooler`, Supabase 6543) break DDL sessions.
- **Amplify (classic) supports Next ≤15 only**, no response streaming (chat falls back to buffered). Env vars set in the Amplify console are NOT visible to server code at runtime: amplify.yml writes them into `apps/web/.env.production`.
- **Neon has no Mumbai region** (closest: Singapore) and the free plan caps compute at 100 CU-hours/month with 5-min scale-to-zero — schedules are aligned so the DB can sleep between job bursts.
- **Gemini**: `gemini-2.5-flash`/`-pro` were shut down 2026-12-01; 3.6+/3.5-Lite reject `temperature`/`top_p`/`top_k` on newer models — don't send them. `gemini-embedding-2` has no `taskType` (prefix the text instead) and returns ONE aggregated vector if you pass several strings as `contents` — wrap each text in its own Content object. Free-tier limits are only visible in the AI Studio dashboard.
- **OpenAI**: `gpt-5-nano`/`gpt-5-mini` shut down 2026-12-11; defaults are `gpt-6-luna` / `gpt-6.1-terra`.
- **Bedrock from ap-south-1**: Nova models need an inference profile (`apac.amazon.nova-lite-v1:0`); no Bedrock embedding model offers 768 dims, so Bedrock-only setups cluster lexically unless `EMBEDDING_PROVIDER=gemini|openai`.
- **Lambda Node 24+ removed callback handlers** — handlers must be `async`.

## Source notes (verified live — see `pnpm sources:check`)

- YourStory: `https://yourstory.com/feed`. ET Tech: `https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms`.
- OpenAI's feed is ~1,400 items / 870 KB: capped by `maxAgeHours`. Mint wraps `pubDate` in CDATA.
- HF Daily Papers: `GET https://huggingface.co/api/daily_papers?date=YYYY-MM-DD&limit=100`; upvotes at `paper.upvotes`.

## Tuned thresholds

- `CLUSTER_HIGH` / `CLUSTER_LOW`: 0.86 / 0.78 (spec defaults — calibration notes go here in phase 3).
