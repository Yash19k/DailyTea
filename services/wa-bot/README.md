> ⚠️ This uses an **unofficial** WhatsApp Web client library. Automating a personal account is against WhatsApp's Terms of Service, and **the number can be banned**. Use a spare number/SIM, never your main one. It posts at most 1–3 messages a day, only to our own group.

# TechPulse WhatsApp bot (optional, off by default)

A small Node service that posts TechPulse's daily digest to one WhatsApp group by itself
(SPEC §10.3). You don't need it: the site's digest page already makes posting three taps
(push reminder → **Send to WhatsApp** → send). Run it only if you accept the risk above.

What it does:

- At `DIGEST_TIME` (08:30 IST by default) it reads today's digest from the site
  (`GET /api/digest/today?format=whatsapp`), waits a random 5–40 s, shows "typing…" for a
  moment, sends the text to `WA_GROUP_JID`, and tells the site (`POST /api/digest/{date}/posted`).
- **Once per day, idempotently.** Before sending, and again right before the send, it checks
  whether the digest was already posted (by someone tapping "Yes, posted" on the site, or by the
  bot). A local ledger (`data/ledger.json`) records every send, so a crash between sending and
  telling the site never leads to a second post.
- If it can't post at 08:30 (restarting, no connection, no Top 5 yet), it tries again every
  10 minutes until 11:30, then gives up for the day.
- Optional (`WA_BOT_BREAKING=true`, off by default): at most **one breaking story a day**,
  only stories the site flags as breaking (hot_display ≥ `BREAKING_THRESHOLD`, ≥ 6 outlets, not
  during the night), checked every 15 minutes between 08:00 and 22:00.
- It never reads or replies to messages and has no commands. It doesn't show as "online",
  syncs no chat history, and ignores status updates and channels.
- `GET /health` (on `127.0.0.1:8080`; `WA_BOT_HEALTH_PORT` in `.env` picks another host port)
  answers 200 while connected (or switched off), 503 otherwise.
- It reports its state to the site every 5 minutes and on every change, so **/admin → WhatsApp
  bot** shows it. When it gets logged out, the site sends a push to the admin's devices:
  "WhatsApp bot logged out. Re-scan the QR."

## What you need

- A **spare** WhatsApp number on a phone you keep (the bot is a "linked device" of that phone;
  the phone needs to come online at least every couple of weeks or WhatsApp unlinks it).
- An always-on machine with Docker and Docker Compose ≥ 2.24: an EC2/Lightsail instance or an
  Oracle Cloud free VM. Not Lambda: the bot keeps a WhatsApp session open.
- The site's URL and its `BOT_TOKEN`. In production it's in SSM:

  ```sh
  aws ssm get-parameter --name /techpulse/prod/BOT_TOKEN --with-decryption \
    --query Parameter.Value --output text --region ap-south-1
  ```

## Set up

On the always-on machine:

```sh
git clone <this repo> techpulse && cd techpulse/services/wa-bot
cp .env.example .env        # fill in SITE_URL and BOT_TOKEN; leave ENABLE_WA_BOT=false for now
```

1. From your main phone, add the spare number to the group (a test group first).
2. Link the bot and find the group's id:

   ```sh
   docker compose run --rm wa-bot groups     # same as `pnpm wa-bot:groups` from the repo root
   ```

   A QR code appears. On the **spare** phone: WhatsApp → Settings → Linked devices → Link a
   device, and scan it. The command then lists the groups with their ids:

   ```
     120363000000000001@g.us            TechPulse test (3 members)
   ```

3. Put the id in `.env` as `WA_GROUP_JID`, set `ENABLE_WA_BOT=true`, and start it:

   ```sh
   docker compose up -d
   docker compose logs -f wa-bot             # "whatsapp … state: connected", "schedule set"
   curl -s http://127.0.0.1:8080/health
   ```

The session lives in the `wa-bot-auth` volume, so restarts and rebuilds don't need a new scan.
Anyone holding that volume can use the WhatsApp account: keep the machine private.

Optional: also set `ENABLE_WA_BOT=true` in the site's configuration (the repo's root
`.env.local`, then `pnpm aws:secrets`), so /admin warns you when the bot has never reported.

### Check it once (test group)

1. Set `DIGEST_TIME` in `.env` to two minutes from now and run `docker compose up -d` (it
   restarts with the new setting).
2. Watch `docker compose logs -f wa-bot`: one `"msg":"digest"` line with `"status":"posted"`
   and `"marked":true`, and the digest arrives in the test group.
3. `docker compose restart wa-bot`: within 10 minutes the log shows `"status":"already-posted"`
   and nothing is sent.
4. Set `DIGEST_TIME=08:30` again, point `WA_GROUP_JID` at the real group, `docker compose up -d`.

The test post counts as that day's digest on the site, so the real group gets its first bot post
the next morning. If someone already tapped "Yes, posted" that day, the bot logs
`already-posted` and sends nothing: test on another day.

## When something goes wrong

| What you see                                      | What to do                                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Push "WhatsApp bot logged out. Re-scan the QR."   | The phone unlinked it (or WhatsApp did). `docker compose restart wa-bot && docker compose logs -f wa-bot`, scan the new QR from the spare phone. |
| /admin: "No scan in time" (state `qr`)            | Same: restart, then scan within a minute.                                                                                                        |
| /admin: bot shows as stale (no report for 20 min) | The machine or container is down: `docker compose ps`, `docker compose logs --tail 100 wa-bot`.                                                  |
| `Another session took over this login`            | Something else used the same session (e.g. `groups` while the bot ran). It reconnects by itself 10 minutes later.                                |
| Digest not posted, log says `no-digest-yet`       | The site had no Top 5 yet. Check the site's jobs (`pnpm prod status`).                                                                           |
| The number got banned                             | That is the risk this README starts with. Switch the bot off (`ENABLE_WA_BOT=false`) and go back to the 3-tap digest page.                       |

To stop the bot: `docker compose down` (the session stays for next time). To remove it for
good: unlink it on the phone (Linked devices → the "TechPulse bot" entry → Log out), then
`docker compose down -v` (deletes the session and the ledger).

## Without Docker

Node ≥ 24 runs the TypeScript sources directly:

```sh
npm ci
npm run groups     # link the phone (QR) and list the groups
npm start          # run
```

Both read `.env` from this folder. The session goes to `./auth` and the ledger to `./data`
(both git-ignored), and `/health` listens on `127.0.0.1:8080` (`HEALTH_PORT`).

## Development

```sh
npm ci             # or `pnpm wa-bot:install` from the repo root
npm run check      # typecheck + unit tests (`pnpm wa-bot:check` from the root)
```

The bot is its own npm package, deliberately outside the pnpm workspace: Baileys and its
dependencies never enter the site's or the Lambdas' `node_modules`. The tests never touch
WhatsApp or the network: posting runs against fakes (`src/poster.test.ts`, `src/runner.test.ts`).

| File                 | What it does                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `src/index.ts`       | `run` (schedule, health, status) and `groups`                                            |
| `src/whatsapp.ts`    | the Baileys session: QR, reconnecting (`src/reconnect.ts` decides), send, typing, groups |
| `src/poster.ts`      | posting the digest / a breaking story once                                               |
| `src/runner.ts`      | when to try: the digest window, one attempt at a time                                    |
| `src/api.ts`         | the TechPulse API, with `BOT_TOKEN`                                                      |
| `src/ledger.ts`      | what was sent (`data/ledger.json`)                                                       |
| `src/status.ts`      | heartbeat to `/api/bot/status`                                                           |
| `src/health.ts`      | `GET /health`                                                                            |
| `scripts/vitest.mjs` | starts Vitest from the folder's real path (a Windows shell in `d:\…` loads it twice)     |

Library: [Baileys](https://github.com/WhiskeySockets/Baileys) 7 (npm `baileys`), checked
2026-12-03. Version 7 no longer prints QR codes itself; the bot renders `connection.update`'s
QR with `qrcode-terminal`.
