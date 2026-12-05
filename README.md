# DailyTea

An AI & tech news radar for a WhatsApp group of CS students. Every 30 minutes it pulls the latest AI and tech news from 49 sources and merges duplicate coverage into one story. It ranks stories by how hot they are (and says why) and summarizes any story on demand. Each day it picks the 5 best stories to share, and posting one to the group takes one tap.

<p>
  <img src="docs/screenshots/home.png" alt="Home page: the Top 5 to share today, then the ranked feed" width="70%">
  <img src="docs/screenshots/home-phone.png" alt="The home page on a phone" width="25%">
</p>

More screenshots: [story](docs/screenshots/story.png) · [daily digest](docs/screenshots/digest.png) · [trend radar](docs/screenshots/trends.png) · [weekly quiz](docs/screenshots/quiz.png) · [admin](docs/screenshots/admin.png). How the parts fit together: [docs/architecture.md](docs/architecture.md).

- [Quick start (local)](#quick-start-local)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [The site](#the-site)
- [Deploying to AWS](#deploying-to-aws)
- [Costs](#costs)
- [Operating DailyTea](#operating-dailytea)
- [Tests](#tests)
- [Optional WhatsApp bot](#optional-whatsapp-bot)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)

## Quick start (local)

You need Node ≥ 24, pnpm 12 (`npm i -g pnpm@12`) and Docker (Docker Desktop on Windows and macOS). The commands work in bash, Git Bash and PowerShell.

```bash
pnpm install
cp .env.example .env.local      # the defaults work with pnpm db:up; add a Gemini key for the AI features
pnpm gen:tokens --write         # ADMIN_TOKEN (the /admin login) and BOT_TOKEN, written into .env.local
pnpm gen:vapid --write          # push notification keys, written into .env.local
pnpm db:up                      # Postgres 18 + pgvector on localhost:5433
pnpm db:migrate
pnpm ingest:once                # add the sources, fetch them all, process and rank; prints a report
pnpm job share-picker           # pick today's Top 5
pnpm dev                        # http://localhost:3000 (admin: /admin with ADMIN_TOKEN)
```

The first `pnpm ingest:once` fetches about 700 articles. With a Gemini key it takes about 7 minutes more, because the free tier embeds 100 texts a minute. Nothing runs on a schedule locally: run `pnpm ingest:once` again, `pnpm job <name>`, or the Run buttons on `/admin`.

## Configuration

Every setting is an environment variable, checked at startup by [`packages/core/env.ts`](packages/core/env.ts). [`.env.example`](.env.example) lists them all with comments. Locally they come from the root `.env.local`, which git ignores; an empty `KEY=` means unset. In production they live in AWS SSM Parameter Store (see [Deploying to AWS](#deploying-to-aws)).

| Variable                                 | What it does                                                                            | Default                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `DATABASE_URL`                           | Postgres with pgvector                                                                  | the `pnpm db:up` database                       |
| `TEST_DATABASE_URL`                      | the database the integration and end-to-end tests **wipe**: keep it local               | `dailytea_test` on the same server              |
| `GEMINI_API_KEY`                         | the AI features: a free key from [Google AI Studio](https://aistudio.google.com/apikey) | none: fallbacks                                 |
| `LLM_PROVIDER`                           | `gemini`, `openai`, `bedrock` or `none`                                                 | `gemini`                                        |
| `LLM_MODEL_FAST`                         | classification, Top 5 scoring, Ask, and the fallback for the smart model                | `gemini-3.5-flash-lite`                         |
| `LLM_MODEL_SMART`                        | summaries and the weekly quiz                                                           | `gemini-3.8-flash`                              |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`  | the vectors that group coverage into stories (768 dimensions)                           | `auto` (the LLM provider), `gemini-embedding-2` |
| `LLM_DAILY_CALL_CAP`                     | hard limit on LLM calls a day, on top of per-feature caps                               | 800                                             |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | the Bluesky source: `name.bsky.social` and an app password (never the account one)      | source skipped                                  |
| `SITE_URL`                               | the public URL, used in shared links and in the crawler's user agent                    | `http://localhost:3000`                         |
| `ADMIN_TOKEN`                            | the `/admin` login (`pnpm gen:tokens --write`)                                          | admin off                                       |
| `BOT_TOKEN`                              | the optional WhatsApp bot's key for the site's API                                      | bot API off                                     |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`  | web push (`pnpm gen:vapid --write`)                                                     | push off                                        |
| `DIGEST_TIME`                            | when the daily digest is built and pushed, IST                                          | `08:30`                                         |
| `BREAKING_THRESHOLD`                     | the hot-meter percentile a breaking alert needs                                         | 97                                              |
| `SHARE_LINK_TARGET`                      | shared links open the `original` article or the DailyTea `story` page                   | `original`                                      |
| `CLUSTER_HIGH`, `CLUSTER_LOW`            | similarity thresholds for merging coverage (tuned for `gemini-embedding-2`)             | 0.92, 0.86                                      |

Without an LLM key everything still runs on fallbacks:

- Stories are grouped by headline similarity and keep their source's category. Entities come from a built-in list.
- The Top 5 follows the hot meter alone. It still takes at most two stories per category, and every Hacker News story keeps the Dev Tools category, so it can show fewer than five.
- Summaries show a labelled excerpt of the article.
- Ask answers with the story's own summary or lead.
- The quiz builds its questions from headlines.

## How it works

1. **Ingest.** Every 30 minutes (every 2 hours at night) each source is fetched: RSS feeds, Hacker News, Hugging Face Papers, GitHub Trending, Google News searches, Lobsters, DEV, Bluesky and two scraped lab news pages.
2. **Process.** Each new article is read for internal use (never republished) and embedded. It joins the story it repeats, or starts a new one.
3. **Classify.** The LLM gives each new story a category, tags and named entities.
4. **Rank.** A few minutes after each ingest, each story of the last 72 hours gets a hot score, a 0–100 hot meter and up to three "why it's hot" chips.
5. **Pick.** Every hour from 08:08 to 23:08 IST the share picker chooses the Top 5 and pre-writes their summaries. At 08:30 IST the daily digest is stored and pushed.
6. **Share.** A tap builds the WhatsApp message on the phone and opens the share sheet.

The diagram in [docs/architecture.md](docs/architecture.md) shows which AWS piece does each step.

### Sources

All sources live in [`packages/core/sources/sources.config.ts`](packages/core/sources/sources.config.ts) as data. `pnpm seed` inserts new ones. After that the database (and `/admin`) owns weights, cadence and on/off. DailyTea identifies itself as `DailyTeaBot/1.0 (+SITE_URL/about)` and sends conditional requests. It honours robots.txt for crawled pages, and it switches off sources that keep failing rather than working around blocks. Bluesky needs `BLUESKY_HANDLE` and `BLUESKY_APP_PASSWORD`; without them, that source is skipped. Techmeme is read as an editors' pick: a story it carries gains a high-authority outlet, and its headlines are cleaned of the "(Author/Publication)" credit.

### Pipeline and AI

```bash
pnpm job                        # list the jobs
pnpm job process                # extract → embed → cluster new articles
pnpm job classify               # label up to 100 unclassified stories (needs an LLM key)
pnpm calibrate:clusters         # check clustering on live data (CLAUDE.md, "Tuned thresholds")
```

Every LLM call goes through one client ([`packages/core/llm/client.ts`](packages/core/llm/client.ts)). It enforces the daily caps, records usage, backs off when a model is overloaded, validates replies, and falls back when a model fails.

### Ranking

Before scoring, the rank job merges stories that ended up split in two. A story scores higher when:

- more different outlets cover it;
- it has engagement on Hacker News, Bluesky, GitHub Trending, Hugging Face Papers or Lobsters;
- its outlets are trusted (each source has a weight);
- outlets keep joining it in the last 2 hours;
- the AI rates the event itself as important (1–5, given when it sorts the story: a frontier model launch or a $1B deal scores high, a minor tip low);
- people in the group react to it.

The score decays with age. A single article with no engagement scores 0, so the top of the feed is always corroborated or discussed. Readers see the score as a 0–100 hot meter: the story's percentile among the last 48 hours' stories that score above 0. Next to it, up to three chips say why the story is hot ("Covered by 6 sources", "🔥 340 pts · 120 comments on HN", "Rising fast · +3 sources in 2h", "Major story").

```bash
pnpm job engagement             # refresh HN / Bluesky / HF Papers counts for stories < 48 h old
pnpm job rank                   # merge split stories, score, write chips, claim a breaking alert
pnpm report:hot                 # re-rank the local DB and print the top 10 with their chips
```

The weights were tuned on live data (PLAN.md assumption 37). They are stored in the database, so `/admin` can change them without a deploy. A breaking-news alert needs a story in the top 3 % that 6 or more outlets cover. At most two go out a day, and none at night (23:00–07:30 IST).

## The site

- **`/`**: the Top 5 strip, then the feed.
  - Category tabs, a time window (6h / 24h / 7d) and a sort (hot / new / most covered) live in the URL, so every view can be linked.
  - Search looks back 7 days.
  - On a desktop, `j` / `k` move between stories, `/` jumps to search, and `s` / `w` summarize or share the story in focus.
- **`/story/<id>`**: one story with every outlet that covered it, its discussion links (HN, Lobsters, Bluesky), tags and related stories.
  - **Ask about this story** answers questions from the story's own articles only. Answers stream in. A conversation takes 6 questions, and a device 20 a day.
- **`/digest/today`**: the daily digest. It holds the Top 5 at 08:30 IST plus the rising trends, with one button to send the whole digest to WhatsApp. `/digest` lists past days. Each digest has a preview image for links.
- **`/trends`**: the trend radar. It lists the companies, people and products in more stories today than on a usual day this week; tap one for its stories. It needs a week of history before the "usual day" means much.
- **`/group`**: the group's picks, which are the stories the most people reacted to (🔥 🤯 👀 🧠) in the last 48 hours, and what the group shared.
- **`/quiz`**: every Sunday at 10:00 IST, 10 questions from the week's top stories, each checked against a sentence in its source. Each device gets one try, and scores go on a leaderboard by nickname. Past weeks stay open for practice.
- **`/about`**: how the pipeline and ranking work (with the live weights), the health of every source, and the rules for publishers.
- **`/admin`**: see [Operating DailyTea](#operating-dailytea).

There are no accounts. The site asks once for a nickname, which is kept on the device, when someone shares or plays the quiz. DailyTea installs as an app (Add to Home Screen), and the last loaded feed stays readable offline. The bell turns on push notifications for the daily digest and for breaking news, optionally only in chosen categories. On an iPhone, push works only after Add to Home Screen.

The site shows headlines, outlets, short feed excerpts (≤ 30 words), the outlet's own thumbnail (SPEC §8.3: the picture the feed or page offers, credited to its outlet), AI summaries and outlet favicons, and always links to the original article. It never shows article text. Thumbnails load straight from the outlet without a referrer; a story without one gets a tile in its category's colour. The JSON API behind it starts at `GET /api/feed`, `/api/story/<id>` and `/api/top5`. Errors look like `{ "error": { "code": "…", "message": "…" } }`.

### Summaries and sharing

- **Summarize** opens a panel under the story with four AI summaries:
  - TL;DR: three bullets and a bottom line;
  - Simple: for first-years;
  - Why it matters;
  - Key terms.

  Each is written once per version of the story and then cached; the hottest stories have their TL;DR ready before anyone asks. Without an LLM, or once the daily cap is used up, the panel shows a short excerpt of the article instead, labelled as such. Each device gets 30 new summaries a day; cached ones are free.

- **Top 5 to share today** is picked every hour from 08:08 to 23:08 IST.
  - An LLM rates the 30 hottest stories for the group (new? does it matter? will it start a discussion? does it fit the group?) and writes a one-line hook. The pick mixes that rating with the hot meter.
  - It takes at most two stories per category, and includes a research or dev-tools story when there is a good one.
  - It skips anything close to what the group shared in the last 3 days, and changes only when a new story is clearly better.
- **Send to WhatsApp** builds the message on the spot: headline, hook, two TL;DR bullets, the link and how many sources cover it. It opens the phone's share sheet, or WhatsApp Web on a computer. **Copy** puts the same message on the clipboard.
  - Then the site asks "Posted it to the group?".
  - A "Yes" records the share. The card then shows "Shared by Riya · 2h ago", and the picker leaves the story out for a week.

With `SHARE_LINK_TARGET=story`, shared links point to the DailyTea story page instead of the original article.

## Deploying to AWS

Production runs in `ap-south-1` (Mumbai) as three CloudFormation stacks:

| Stack           | Template                                                     | What it holds                                                                                                    |
| --------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `dailytea-base` | [`infra/base.yaml`](infra/base.yaml)                         | the deploy-artifacts bucket, the `dailytea-alerts` topic, a $5/month budget                                      |
| `dailytea-web`  | [`services/web/template.yaml`](services/web/template.yaml)   | the site: Next.js on Lambda behind its function URL (CloudFront optional)                                        |
| `dailytea-jobs` | [`services/jobs/template.yaml`](services/jobs/template.yaml) | 12 job functions, their schedules (EventBridge Scheduler, IST), two SQS queues with dead-letter queues, 3 alarms |

The database is not on AWS: it is [Neon](https://neon.tech)'s free serverless Postgres, in Singapore (`aws-ap-southeast-1`, Neon's closest region to Mumbai).

You need:

- an AWS account;
- a Neon project: Postgres 18, region AWS Asia Pacific (Singapore). Put its two connection strings in `.env.local`: the pooled one (host ending `-pooler…`) as `PROD_DATABASE_URL`, the direct one as `PROD_DATABASE_URL_UNPOOLED`;
- the AWS CLI v2, logged in (`aws configure` or `aws sso login`) as someone who can manage CloudFormation, IAM roles, Lambda, S3, SQS, EventBridge Scheduler, SSM, CloudWatch, SNS and Budgets;
- the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) ≥ 1.173;
- your `.env.local` with at least `GEMINI_API_KEY`.

Deploy from the repository root, in this order:

```bash
pnpm deploy:base        # artifacts bucket, alerts topic, budget; also writes the config to SSM
pnpm prod migrate       # create the tables on Neon
pnpm prod seed          # add the sources
pnpm deploy:web         # build the site, deploy it, store its URL as SITE_URL
pnpm deploy:jobs        # bundle and deploy the jobs; the schedules start at once
pnpm prod status        # versions, row counts and the job runs of the last 24 hours
```

`pnpm deploy:web` prints the site's URL. To get alarm and budget e-mails, deploy the base stack with an address: `ALERT_EMAIL=you@example.com pnpm deploy:base`. AWS then sends a confirmation link. By default no address is subscribed. Later deploys keep the address, so set it only once.

**Configuration.** Production settings live in SSM Parameter Store under `/dailytea/prod/`. `pnpm aws:secrets` writes them; `deploy:base` and `deploy:web` run it too.

- Settings and API keys come from your `.env.local`, through an allowlist: models, thresholds, `GEMINI_API_KEY`, Bluesky.
- `ADMIN_TOKEN`, `BOT_TOKEN` and the VAPID keys are generated once for production. Your local ones are never copied.
- `DATABASE_URL` and `DATABASE_URL_UNPOOLED` come from `PROD_DATABASE_URL` and `PROD_DATABASE_URL_UNPOOLED` in `.env.local`; `SITE_URL` comes from the web stack.

It prints names, never values. To read one, run `aws ssm get-parameter --name /dailytea/prod/ADMIN_TOKEN --with-decryption --query Parameter.Value --output text --region ap-south-1`. In Git Bash, put `MSYS_NO_PATHCONV=1` in front, or Git Bash rewrites the name into a Windows path.

**Changing a setting**: edit `.env.local`, then run `pnpm aws:secrets`, `pnpm deploy:web` and `pnpm deploy:jobs`. The functions read SSM only when they start. Each deploy passes them a hash of the parameters' versions (`CONFIG_VERSION`), so a changed value restarts them even when the code is the same. `pnpm aws:secrets` never deletes a parameter: remove one with `aws ssm delete-parameter`.

**Updating the code**: `pnpm deploy:web` for the site, `pnpm deploy:jobs` for the jobs. After a schema change, run `pnpm prod migrate` first. `pnpm prod job <name>` runs one job against production, and `pnpm logs:<function>` tails a function's logs (`pnpm logs:rank`).

**CloudFront**: AWS Support must verify a new account before it can create CloudFront distributions. Until then the site is the Lambda function URL. After verification, run `ENABLE_CDN=true pnpm deploy:web` once. The choice is kept for later deploys, and SITE_URL moves to the CloudFront address.

**The database sleeps.** Neon suspends the compute after 5 idle minutes and wakes it on the next query, in about half a second. The free plan includes 100 compute-hours a month, so the jobs run in bursts: every 30 minutes from 07:00 to midnight IST and every 2 hours at night, with the database asleep in between. `pnpm neon:usage` shows the hours used this month (it needs `NEON_API_KEY` and `NEON_PROJECT_ID` in `.env.local`). A Lambda container frozen while the database slept may still hold closed connections; `db/stale.ts` tests a connection that has been idle for a minute before using it. Connections use TLS, and the connection strings exist only in your `.env.local` and SSM.

## Costs

| Item                                                              | Per month            |
| ----------------------------------------------------------------- | -------------------- |
| Neon free plan: 0.25 CU compute, scale to zero (Singapore)        | $0                   |
| CloudWatch: 14 alarm metrics, of which 10 are free                | about $0.40          |
| Lambda, SQS, EventBridge Scheduler, SSM, SNS, S3, CloudWatch Logs | within the free tier |
| Gemini                                                            | $0 on the free tier  |

- Nothing on AWS runs all the time, so the bill is the alarms. On the AWS Free plan the account's credits pay it; the Billing console's Credits page shows what is left.
- Neon's free plan stops the database for the rest of the month if the compute-hours run out; it never bills. Its paid Launch plan charges by compute-hour if more is ever needed.
- The `dailytea-monthly` budget ($5, measured after credits) alerts at 80 % of actual and 100 % of forecast spend.
- LLM spending is capped by `LLM_DAILY_CALL_CAP` and the per-feature caps. On a paid Gemini tier, raise `EMBED_TEXTS_PER_MINUTE`.

## Operating DailyTea

### Is it working?

- **`/admin` → Jobs**: the last 50 runs with their results, and buttons to run ingest, rebuild the Top 5 or the digest, or regenerate the quiz.
- **`pnpm prod status 24`**: runs, failures and the last error of every job in the last 24 hours.
- **`/api/health`**: 200 while the database answers, 503 when it doesn't.
- **Alarms**, sent to `dailytea-alerts`:
  - a pipeline function with more than 5 errors in an hour;
  - any error in the digest, trends, quiz or admin-run functions;
  - any message in a dead-letter queue.

### Adding a source

1. Add it to [`sources.config.ts`](packages/core/sources/sources.config.ts). An RSS feed is one `rss(id, name, url, category, weight)` entry.
2. Run `pnpm sources:check --only <id>`. It should print `OK`; `EMPTY` is normal for a blog that posts rarely.
3. Run `pnpm seed` locally and `pnpm prod seed` in production.

From then on, change its weight or turn it off in `/admin` → Sources. Prefer a feed to scraping. If a site answers 403 or 429, or its robots.txt disallows a crawled page, the site doesn't want the bot: leave the source off (`enabled: false`) and note why next to it. Never change the user agent or work around a block.

### Tuning ranking

- **`/admin` → Ranking**: sliders for the hot-score weights, with a live preview of the top 10 under the new weights. Save stores them in the database and re-ranks at once; no deploy.
- **`/admin` → Sources**: each source's weight (how much its coverage counts) and on/off.
- **Locally**: `pnpm report:hot` prints the top 10 with their chips; `--engagement` refreshes the HN and Bluesky counts first.
- **Breaking alerts**: `BREAKING_THRESHOLD` sets the percentile.
- **Story grouping**: `CLUSTER_HIGH` and `CLUSTER_LOW`. Run `pnpm calibrate:clusters` and read its pairs before changing them.

### Checking costs and quotas

- **AWS**: the Billing console (Bills, Credits) and the `dailytea-monthly` budget.
- **LLM**: `/admin` → LLM usage shows today's calls per feature against the caps. Every request counts, failed ones too. The daily cap is `LLM_DAILY_CALL_CAP`; the per-feature caps live in the `settings` table (`llm_caps`).
- **Gemini**: its free-tier limits show only in the [AI Studio](https://aistudio.google.com) dashboard. Embeddings allow 100 texts a minute (`EMBED_TEXTS_PER_MINUTE`). The smart model has a small daily quota; once it is used up, summaries come from the fast model.

### Switching the LLM provider

Set the variables below in `.env.local`, then run `pnpm aws:secrets`, `pnpm deploy:web` and `pnpm deploy:jobs`.

- **Gemini** (default): `GEMINI_API_KEY`, `LLM_MODEL_FAST`, `LLM_MODEL_SMART`.
- **OpenAI**: `LLM_PROVIDER=openai`, `OPENAI_API_KEY`, `OPENAI_MODEL_FAST`, `OPENAI_MODEL_SMART`.
- **Amazon Bedrock**: `LLM_PROVIDER=bedrock` and `BEDROCK_MODEL_ID`. From ap-south-1 that is an inference profile such as `apac.amazon.nova-lite-v1:0`. Bedrock has two extra requirements:
  - The functions' IAM roles need `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`. The templates don't grant them yet.
  - The account needs Bedrock quota (Service Quotas → Amazon Bedrock). On the AWS Free plan account DailyTea was built on, the Nova quotas are 0, so Bedrock refused every call ("Too many tokens per day").
- **`none`**: no AI; everything uses its fallback.

`EMBEDDING_PROVIDER=auto` follows `LLM_PROVIDER`. To keep the current vectors when you switch, set `EMBEDDING_PROVIDER=gemini` and keep `GEMINI_API_KEY`. Vectors from two embedding models can't be compared. After an embedding change, stories already in the 72-hour window stop merging with new coverage until they age out. Check the thresholds for the new model with `pnpm calibrate:clusters` first.

The OpenAI and Bedrock adapters pass their unit tests, but neither has answered a live call yet. A wrong key or model doesn't break the site: every feature falls back.

### When a source breaks

- `/admin` → Sources shows every source as Healthy, Needs a look, Failing or Off, with its last status and error. `/about` shows the same health publicly. After 5 failures in a row a source turns itself off; turning it back on resets the count.
- `pnpm sources:check --only <id>` fetches it live and prints `FAIL` with the reason, `EMPTY` (fetched, nothing new) or `SKIP` (credentials missing).
- **The feed moved**: fix the URL in `sources.config.ts`, then run `pnpm prod seed --sync`.
- **A scraped page changed its markup** (these are marked `brittle`): fix the fetcher and add a small synthetic test fixture.
- **403, 429 or robots.txt**: the site refuses the bot. Leave the source off and note why, as `sources.config.ts` does for VentureBeat AI.

`/admin` also shows the WhatsApp bot's status and can purge a nickname's reactions and shares.

## Tests

```bash
pnpm check                      # typecheck + lint + unit tests (Vitest)
pnpm test:int                   # database integration tests (needs pnpm db:up)
pnpm test:e2e                   # Playwright: a production build on a seeded test database
pnpm wa-bot:check               # the optional WhatsApp bot: typecheck + unit tests
```

- `test:int` and `test:e2e` wipe `TEST_DATABASE_URL` and refuse a non-local database.
- The end-to-end tests build the app and serve it on port 3100.
- They use your installed Google Chrome. Run with `PW_CHANNEL=` to use Playwright's own Chromium instead, after `pnpm --filter @dailytea/web exec playwright install chromium`.
- Tests never call a real LLM; replies are scripted.
- On a phone profile, Lighthouse scores the home page 98 for performance and 100 for accessibility.

## Optional WhatsApp bot

[`services/wa-bot`](services/wa-bot/README.md) can post the daily digest to the group by itself, and optionally one breaking story a day. It is off by default. It runs on a small always-on machine, not on Lambda, and talks to the site only through its API with `BOT_TOKEN`. Read the warning at the top of its README first: it needs a spare WhatsApp number.

## Tech stack

- **Language and tooling**: TypeScript 6 (strict), pnpm 12 workspaces, Node ≥ 24, Zod 4 for every schema.
- **Site**: Next.js 15 (App Router), Tailwind CSS v4, TanStack Query; installable as an app with a hand-written service worker and web push.
- **Database**: Postgres 18 with pgvector 0.8 through Drizzle ORM; Docker locally, Neon in production.
- **AI**: Gemini by default (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-embedding-2`), with OpenAI and Amazon Bedrock behind the same interface.
- **AWS**: Lambda (arm64) for the site and the jobs, EventBridge Scheduler, SQS, SSM Parameter Store, CloudWatch and SNS, deployed with SAM and CloudFormation.
- **Tests**: Vitest for unit and database tests, Playwright for end-to-end tests; ESLint 9 and Prettier.
- **WhatsApp bot (optional)**: Baileys 7 in Docker.

## Repository layout

```
apps/web/          the Next.js site and its API routes (thin: validate, call core, respond)
packages/core/     all the domain logic: sources, pipeline, ranking, LLM client, feed, summaries, digest, quiz…
services/jobs/     the scheduled Lambda jobs (SAM template + esbuild bundle)
services/web/      packages apps/web for Lambda (Lambda Web Adapter), plus the optional CloudFront stack
services/wa-bot/   the optional WhatsApp bot (its own npm package, outside the workspace)
infra/base.yaml    the base stack: artifacts bucket, alerts topic, budget
scripts/           the CLI scripts behind the pnpm commands
docs/              the architecture diagram and the screenshots
```

## Documentation

- [SPEC.md](SPEC.md): the product and technical specification
- [PLAN.md](PLAN.md): phases, tasks and the assumptions made along the way
- [CLAUDE.md](CLAUDE.md): stack, commands, conventions and gotchas
- [docs/architecture.md](docs/architecture.md): the architecture diagram
