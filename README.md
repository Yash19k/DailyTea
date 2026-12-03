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

Run `pnpm check` (typecheck + lint + unit tests), `pnpm test:int` (DB integration tests,
needs `pnpm db:up`) and, after web changes, `pnpm test:e2e` before committing.

### Sources

All sources live in [`packages/core/sources/sources.config.ts`](packages/core/sources/sources.config.ts)
as data (RSS feeds, Hacker News, Hugging Face Papers, GitHub Trending, Google News searches, Lobsters,
DEV, Bluesky and two scraped lab news pages). `pnpm seed` inserts new ones; after that the database
(and later `/admin`) owns weights, cadence and on/off. TechPulse identifies itself as
`TechPulseBot/1.0 (+SITE_URL/about)`, sends conditional requests, honours robots.txt for crawled pages,
and disables sources that keep failing rather than working around blocks. Bluesky needs an app password
(`BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`); without it, that source is skipped.

### Pipeline and AI

After ingestion, each new article is processed: the article page is read for internal use
(never republished), embedded, and grouped with other coverage of the same story; then new
stories get a category, tags and named entities from the LLM.

```bash
pnpm job                        # list the jobs
pnpm job process                # extract → embed → cluster new articles
pnpm job classify               # label up to 100 unclassified stories (needs an LLM key)
pnpm calibrate:clusters         # check clustering on live data (see CLAUDE.md "Tuned thresholds")
```

AI features use Google Gemini by default: create a free API key in
[Google AI Studio](https://aistudio.google.com/apikey) and set `GEMINI_API_KEY` in `.env.local`.
Without a key everything still runs: stories are grouped by headline similarity, keep their
source's category, and entities come from a built-in list. Every LLM call has a daily cap
(`LLM_DAILY_CALL_CAP` plus per-feature caps) so a bug can't run up a bill.

### Ranking

Every 15 minutes the rank job scores each story from the last 72 hours. Before scoring, it merges stories that ended up split in two. A story scores higher when:

- more different outlets cover it;
- it has engagement on Hacker News, Bluesky, GitHub Trending, Hugging Face Papers or Lobsters;
- its outlets are trusted;
- outlets keep joining it in the last 2 hours.

The score decays with age. A single article with no engagement scores 0, so the top of the feed is always corroborated or discussed. Readers see the score as a 0–100 hot meter: the story's percentile among the last 48 hours' stories. Next to it, up to three chips say why the story is hot ("Covered by 6 sources", "🔥 340 pts · 120 comments on HN", "Rising fast · +3 sources in 2h").

```bash
pnpm job engagement             # refresh HN / Bluesky / HF Papers counts for stories < 48 h old
pnpm job rank                   # merge split stories, score, write chips, claim a breaking alert
pnpm job merge                  # check the whole 72 h window for split stories
pnpm report:hot                 # re-rank the local DB and print the top 10 with their chips
```

The weights were tuned on live data (PLAN.md assumption 37). They are stored in the database, so the admin page can change them without a deploy. A breaking-news alert needs a story in the top 3 % that 6 or more outlets cover. At most two go out a day, and none at night (23:00–07:30 IST).

### The site

`pnpm dev` serves the site at http://localhost:3000 (`pnpm build && pnpm start` for a production build).

- **`/`**: the Top 5 strip, then the feed. Category tabs, a time window (6h / 24h / 7d) and a sort (hot / new / most covered) live in the URL, so every view can be linked. Search looks back 7 days. On a desktop, `j` / `k` move between stories and `/` jumps to search.
- **`/story/<id>`**: one story with every outlet that covered it, the discussion links (HN, Lobsters, Bluesky), its tags and related stories. Links to stories that were later merged redirect to the surviving story.
- **`/about`**: how the pipeline and ranking work (with the live weights), the health of every source, and the rules for publishers.

The site shows headlines, outlets, short feed excerpts (≤ 30 words) and outlet favicons, and always links to the original article. It never shows article text or publisher images. The JSON API behind it is `GET /api/feed`, `/api/story/<id>` and `/api/top5`; errors look like `{ "error": { "code": "…", "message": "…" } }`.

```bash
pnpm test:e2e                   # Playwright: production build on a seeded test DB, LLM mocked
```

The end-to-end tests wipe and seed `TEST_DATABASE_URL` (local only), build the app and serve it
on port 3100. They use your installed Google Chrome; run with `PW_CHANNEL=` to use Playwright's own
Chromium instead (`pnpm --filter @techpulse/web exec playwright install chromium` first).
On a phone profile, Lighthouse scores the home page 98 for performance and 100 for accessibility.

## Documentation

- [SPEC.md](SPEC.md) — product and technical specification
- [PLAN.md](PLAN.md) — phases, tasks, assumptions
- [CLAUDE.md](CLAUDE.md) — stack, commands, conventions, gotchas

Setup for production (AWS SAM + Amplify + Neon), costs, and an "Operating TechPulse"
guide will be added as those phases land.
