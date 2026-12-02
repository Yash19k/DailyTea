# TechPulse

An AI & tech news radar for a WhatsApp group. It pulls the latest AI and tech news from
~35 sources every 20 minutes, merges duplicate coverage into one story, ranks stories by
how hot they are (and says why), summarizes any story on demand, picks the 5 best stories
to share each day, and makes posting to WhatsApp one tap.

> Status: under construction — see [PLAN.md](PLAN.md) for progress.

## Quick start (local)

Requirements: Node ≥24, pnpm 12 (`npm i -g pnpm`), Docker Desktop.

```bash
pnpm install
cp .env.example .env.local      # then fill in what you have (all keys optional except DATABASE_URL)
pnpm gen:tokens                 # prints ADMIN_TOKEN / BOT_TOKEN for .env.local
pnpm db:up                      # Postgres 18 + pgvector on localhost:5433
pnpm db:migrate
pnpm sources:check              # fetch every source live (no DB), prints OK / EMPTY / SKIP / FAIL
pnpm ingest:once                # seed sources + fetch them all into the local DB, prints a report
pnpm dev                        # http://localhost:3000
```

Run `pnpm check` (typecheck + lint + unit tests) and `pnpm test:int` (DB integration tests,
needs `pnpm db:up`) before committing.

### Sources

All sources live in [`packages/core/sources/sources.config.ts`](packages/core/sources/sources.config.ts)
as data (RSS feeds, Hacker News, Hugging Face Papers, GitHub Trending, Google News searches, Lobsters,
DEV, Bluesky and two scraped lab news pages). `pnpm seed` inserts new ones; after that the database
(and later `/admin`) owns weights, cadence and on/off. TechPulse identifies itself as
`TechPulseBot/1.0 (+SITE_URL/about)`, sends conditional requests, honours robots.txt for crawled pages,
and disables sources that keep failing rather than working around blocks. Bluesky needs an app password
(`BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`); without it, that source is skipped.

## Documentation

- [SPEC.md](SPEC.md) — product and technical specification
- [PLAN.md](PLAN.md) — phases, tasks, assumptions
- [CLAUDE.md](CLAUDE.md) — stack, commands, conventions, gotchas

Setup for production (AWS SAM + Amplify + Neon), costs, how ranking works, and an
"Operating TechPulse" guide will be added as those phases land.
