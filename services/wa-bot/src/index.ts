/**
 * TechPulse's OPTIONAL WhatsApp bot (SPEC §10.3). Read README.md first: it automates a
 * WhatsApp account through an unofficial library, which can get the number banned.
 *
 *   node src/index.ts          run: post the daily digest (and, if enabled, one breaking story)
 *   node src/index.ts groups   link the device if needed, list its groups and their JIDs, exit
 */
import { createRequire } from 'node:module';
import cron from 'node-cron';
import { pino } from 'pino';
import qrcode from 'qrcode-terminal';
import { SiteApi } from './api.ts';
import { loadConfig, siteAccess, type Config } from './config.ts';
import { startHealthServer } from './health.ts';
import { Ledger } from './ledger.ts';
import { BotRunner } from './runner.ts';
import { StatusReporter } from './status.ts';
import { dailyCron, sleep } from './time.ts';
import { WhatsApp } from './whatsapp.ts';

const require = createRequire(import.meta.url);
const BOT_VERSION = (require('../package.json') as { version: string }).version;
const BAILEYS_VERSION = (require('baileys/package.json') as { version: string }).version;
const VERSION = `wa-bot ${BOT_VERSION} · baileys ${BAILEYS_VERSION}`;

const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  base: { service: 'wa-bot' },
  timestamp: pino.stdTimeFunctions.isoTime,
});
const verbose = config.LOG_LEVEL === 'debug' || config.LOG_LEVEL === 'trace';
const baileysLog = log.child({ module: 'baileys' }, { level: verbose ? config.LOG_LEVEL : 'warn' });

function printQr(qr: string): void {
  qrcode.generate(qr, { small: true });
  log.info(
    'Scan this QR with the bot’s phone: WhatsApp → Settings → Linked devices → Link a device',
  );
}

process.on('unhandledRejection', (err) => {
  log.fatal({ err }, 'unhandled rejection');
  process.exit(1); // Docker restarts the container
});

const command = process.argv[2] ?? 'run';
if (command === 'run') await run(config);
else if (command === 'groups') await listGroups(config);
else {
  console.error('Usage: node src/index.ts [run | groups]');
  process.exit(2);
}

async function run(cfg: Config): Promise<void> {
  if (!cfg.ENABLE_WA_BOT) {
    log.warn('ENABLE_WA_BOT is not true: the bot is off and does not connect to WhatsApp.');
    const since = new Date().toISOString();
    // Stays up (idle) so `docker compose up -d` with the defaults doesn't restart in a loop.
    startHealthServer({
      host: cfg.HEALTH_HOST,
      port: cfg.HEALTH_PORT,
      log,
      health: () => ({
        state: 'disabled',
        since,
        detail: 'ENABLE_WA_BOT is not true',
        groupConfigured: Boolean(cfg.WA_GROUP_JID),
        lastPostedDate: null,
        version: VERSION,
      }),
    });
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.once(signal, () => process.exit(0));
    return;
  }

  const { siteUrl, botToken } = siteAccess(cfg);
  const api = new SiteApi({ siteUrl, token: botToken, version: BOT_VERSION });
  const ledger = new Ledger(cfg.DATA_DIR);
  const groupJid = cfg.WA_GROUP_JID ?? null;
  if (!groupJid) {
    log.warn(
      'WA_GROUP_JID is not set: connected, the bot posts nothing. `pnpm wa-bot:groups` lists the JIDs.',
    );
  }

  const reporter = new StatusReporter({
    api,
    log,
    extra: () => ({
      lastPostedDate: ledger.lastDigestDate(),
      groupConfigured: groupJid !== null,
      version: VERSION,
    }),
  });
  const wa = new WhatsApp({
    authDir: cfg.AUTH_DIR,
    logger: baileysLog,
    onQr: printQr,
    onState: (state, detail) => {
      log.info({ state, detail }, 'whatsapp');
      reporter.set(state, detail);
    },
  });
  startHealthServer({
    host: cfg.HEALTH_HOST,
    port: cfg.HEALTH_PORT,
    log,
    health: () => ({
      state: reporter.state,
      since: reporter.since.toISOString(),
      detail: reporter.detail,
      groupConfigured: groupJid !== null,
      lastPostedDate: ledger.lastDigestDate(),
      version: VERSION,
    }),
  });
  // Before connecting: `docker compose down` must stop it cleanly at any point.
  const shutdown = async (signal: string) => {
    log.info({ signal }, 'stopping (the linked device stays linked)');
    for (const task of cron.getTasks().values()) await task.stop();
    await wa.stop();
    await reporter.stop();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  reporter.start();
  await wa.start();

  if (groupJid) {
    const runner = new BotRunner(
      { api, wa, ledger, groupJid, log, sleep, random: Math.random, now: () => new Date() },
      { digestTime: cfg.DIGEST_TIME, timeZone: cfg.TIMEZONE, breaking: cfg.WA_BOT_BREAKING },
    );
    const opts = { timezone: cfg.TIMEZONE, noOverlap: true };
    const report = (what: string) => (outcome: object | null) => {
      if (outcome) log.info(outcome, what);
    };
    cron.schedule(dailyCron(cfg.DIGEST_TIME), () => runner.digestTick().then(report('digest')), {
      ...opts,
      name: 'digest',
    });
    // Catch-up ticks inside the digest window (they do nothing once it is out).
    cron.schedule('*/10 * * * *', () => runner.digestTick().then(report('digest')), {
      ...opts,
      name: 'digest-retry',
    });
    if (cfg.WA_BOT_BREAKING) {
      cron.schedule('5,20,35,50 * * * *', () => runner.breakingTick().then(report('breaking')), {
        ...opts,
        name: 'breaking',
      });
    }
    log.info(
      { digestTime: cfg.DIGEST_TIME, timeZone: cfg.TIMEZONE, breaking: cfg.WA_BOT_BREAKING },
      'schedule set',
    );
  }
}

/** `pnpm wa-bot:groups`: links the device if needed, prints the groups and their JIDs. */
async function listGroups(cfg: Config): Promise<void> {
  const open = Promise.withResolvers<void>();
  const wa = new WhatsApp({
    authDir: cfg.AUTH_DIR,
    logger: baileysLog,
    onQr: printQr,
    onState: (state, detail) => {
      if (state === 'connected') open.resolve();
      else if (detail) log.info({ state }, detail);
    },
    onStop: (detail) => open.reject(new Error(detail)),
  });
  await wa.start();
  try {
    await open.promise;
    const groups = await wa.groups();
    if (groups.length === 0)
      console.log('\nThis number is in no groups yet: add it to yours first.');
    else console.log('\nGroups this number is in (put one id in WA_GROUP_JID):\n');
    for (const g of groups) console.log(`  ${g.id.padEnd(34)} ${g.subject} (${g.size} members)`);
  } catch (err) {
    console.error(`\n${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    await wa.stop();
  }
  process.exit();
}
