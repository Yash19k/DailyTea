# DailyTea architecture

DailyTea is one Postgres database with two kinds of code around it:

- **Scheduled jobs** fill and rank the database.
- **The website** reads from it.

Both run on AWS Lambda in `ap-south-1` and share all their logic through `packages/core`. The
database is Neon's serverless Postgres in Singapore, which sleeps between job bursts.
Nothing calls an LLM when someone opens a page: summaries, picks and quizzes are written by the
jobs, or by a member's tap, and then cached.

```mermaid
flowchart LR
  subgraph SRC["News sources (49, as data in sources.config.ts)"]
    direction TB
    FEEDS["RSS / Atom feeds<br/>labs, Indian tech, research"]
    SOCIAL["HN · Lobsters · DEV · Bluesky<br/>HF Papers · Google News · Techmeme"]
    CRAWL["GitHub Trending · lab news pages<br/>(robots.txt honoured)"]
  end

  subgraph AWS["AWS ap-south-1"]
    SCHED["EventBridge Scheduler<br/>Asia/Kolkata"]

    subgraph JOBS["Lambda jobs · Node 26 arm64 · services/jobs"]
      direction TB
      DISPATCH["ingest-dispatch<br/>every 30 min"]
      IW["ingest-worker<br/>fetch one source"]
      PW["process-worker<br/>extract → embed → cluster"]
      CLASSIFY["classify<br/>category · tags · entities"]
      ENGAGE["engagement<br/>HN / Bluesky / HF counts"]
      RANK["rank every 30 min<br/>merge · hot score · why-hot chips · breaking"]
      PICK["share-picker hourly<br/>Top 5 + summaries"]
      DAILY["digest 08:30 · trends hourly<br/>quiz Sun 10:00 · cleanup 04:10"]
      ADMINRUN["admin-run<br/>(run-now from /admin)"]
    end

    IQ[["SQS IngestQueue + DLQ"]]
    PQ[["SQS ProcessQueue + DLQ"]]
    SSM["SSM Parameter Store<br/>/dailytea/prod/*"]
    WEB["Lambda: Next.js 15 standalone<br/>+ Lambda Web Adapter<br/>function URL · CloudFront optional"]
    OPS["CloudWatch alarms · $5 budget<br/>→ SNS dailytea-alerts"]
  end

  DB[("Neon Postgres 18 + pgvector<br/>Singapore · scales to zero")]
  LLM["LLM provider<br/>Gemini (default) · Bedrock · OpenAI<br/>llm/client.ts: caps · usage · fallbacks"]
  PUSH["Web Push services"]
  USERS["Group members<br/>browser / installed PWA"]
  WA["WhatsApp group"]
  BOT["Optional WhatsApp bot<br/>Docker on a VM · services/wa-bot"]

  SCHED --> DISPATCH & CLASSIFY & ENGAGE & RANK & PICK & DAILY
  DISPATCH --> IQ --> IW
  IW -- "honest UA, conditional GET" --> SRC
  IW --> DB
  IW --> PQ --> PW
  PW --> DB
  CLASSIFY & PICK & DAILY & PW <--> LLM
  ENGAGE & RANK & PICK & DAILY --> DB
  RANK & DAILY --> PUSH
  JOBS -. config at cold start .-> SSM
  JOBS -. errors, DLQ depth .-> OPS

  USERS <-- "pages · /api/*" --> WEB
  WEB <--> DB
  WEB -- "a tap: summary, ask" --> LLM
  WEB -- "run now" --> ADMINRUN
  PUSH --> USERS
  USERS -- "Send to WhatsApp: one tap" --> WA
  BOT -- "BOT_TOKEN: /api/digest, /api/bot/*" --> WEB
  BOT -. "off by default" .-> WA
```

## How a story gets to the group

1. **Ingest.** Every 30 minutes (every 2 hours at night), `ingest-dispatch` puts one message per due
   source on the ingest queue. `ingest-worker` fetches the source through `util/http.ts`: an
   honest `DailyTeaBot` user agent, conditional requests and per-host limits. New articles go
   to the database and onto the process queue.
2. **Process.** `process-worker` reads the article page for internal use only (it is never
   served), embeds the headline and excerpt, and either joins an existing story (similarity
   ≥ 0.92, or ≥ 0.86 when the headlines also overlap) or starts a new one. Without an embedding
   key it groups by headline overlap alone.
3. **Understand.** `classify` gives new stories a category, tags and named entities;
   `engagement` refreshes HN points, Bluesky likes and HF upvotes for stories under 48 hours old.
4. **Rank.** `rank` folds split stories together, scores every story from the last 72 hours
   (outlets, engagement, authority, momentum, decayed by age), writes the "why it's hot" chips,
   and claims at most two breaking alerts a day, which become push notifications.
5. **Pick and share.** `share-picker` asks the LLM to rate the 30 hottest stories for the group
   and keeps a stable Top 5 with pre-written summaries. A member taps **Send to WhatsApp**: the
   browser builds the message and opens the share sheet (wa.me on a computer).
6. **Daily and weekly.** `digest` stores the morning digest and pushes a reminder; `trends`
   counts entities per hour; `quiz` writes Sunday's quiz with a supporting sentence for every
   answer; `cleanup` prunes old text and runs.

## Where things live

| Part                                    | Code                                                        | Runs on                                              |
| --------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| Domain logic (all of it)                | `packages/core/*`                                           | imported by the jobs and the site                    |
| Job handlers, schedules, queues, alarms | `services/jobs/src/index.ts`, `services/jobs/template.yaml` | 12 Lambda functions                                  |
| Website and JSON API                    | `apps/web` (route handlers stay thin)                       | 1 Lambda function behind a function URL / CloudFront |
| Web packaging, CloudFront               | `services/web`                                              | SAM stack `dailytea-web`                             |
| Artifacts bucket, alerts, budget        | `infra/base.yaml`                                           | CloudFormation stack `dailytea-base`                 |
| Database                                | `packages/core/db` (schema, migrations)                     | Neon, free plan                                      |
| Configuration and secrets               | `pnpm aws:secrets` → SSM `/dailytea/prod/*`                 | read once per cold start                             |
| Optional WhatsApp bot                   | `services/wa-bot`                                           | Docker on any always-on VM                           |
