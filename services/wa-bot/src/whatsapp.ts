import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  Browsers,
  fetchLatestBaileysVersion,
  isJidNewsletter,
  isJidStatusBroadcast,
  makeWASocket,
  useMultiFileAuthState,
  type ConnectionState,
  type proto,
  type WASocket,
  type WAVersion,
} from 'baileys';
import type { Logger } from 'pino';
import type { BotState } from './api.ts';
import type { Sender } from './poster.ts';
import { onClose } from './reconnect.ts';
import { sleep } from './time.ts';

export interface WhatsAppOptions {
  /** Where the linked-device session lives (a mounted volume in Docker). */
  authDir: string;
  /** Baileys' logger: it is chatty, so give it `warn` unless debugging. */
  logger: Logger;
  onQr: (qr: string) => void;
  onState: (state: BotState, detail: string | null) => void;
  /** The session stopped and needs a person: relink, or restart for a new QR. */
  onStop?: (detail: string) => void;
}

export interface GroupInfo {
  id: string;
  subject: string;
  size: number;
}

/**
 * One WhatsApp Web session (a "linked device"). It never reads or answers messages: there
 * is no message handler, history sync is off, and status/channel updates are ignored.
 */
export class WhatsApp implements Sender {
  readonly #opts: WhatsAppOptions;
  #sock: WASocket | null = null;
  #connected = false;
  #attempt = 0;
  #stopped = false;
  #retry: NodeJS.Timeout | null = null;
  /** Recent sends, for WhatsApp's retry requests (a member's phone failed to decrypt one). */
  readonly #sent = new Map<string, proto.IMessage>();

  constructor(opts: WhatsAppOptions) {
    this.#opts = opts;
  }

  get connected(): boolean {
    return this.#connected;
  }

  async start(): Promise<void> {
    this.#stopped = false;
    this.#opts.onState('starting', null);
    await this.#connect();
  }

  async #connect(): Promise<void> {
    this.#retry = null;
    if (this.#stopped) return;
    const { state, saveCreds } = await useMultiFileAuthState(this.#opts.authDir);
    const version = await currentVersion(this.#opts.logger);
    const sock = makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      logger: this.#opts.logger,
      browser: Browsers.ubuntu('TechPulse bot'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      shouldIgnoreJid: (jid) => isJidStatusBroadcast(jid) || Boolean(isJidNewsletter(jid)),
      getMessage: async (key) => (key.id ? this.#sent.get(key.id) : undefined),
    });
    this.#sock = sock;
    sock.ev.on('creds.update', () => void saveCreds());
    sock.ev.on('connection.update', (update) => void this.#onUpdate(sock, update));
  }

  async #onUpdate(sock: WASocket, update: Partial<ConnectionState>): Promise<void> {
    if (sock !== this.#sock) return; // a late event from a socket we already replaced
    if (update.qr) {
      this.#opts.onQr(update.qr);
      this.#opts.onState(
        'qr',
        'Scan the QR in the bot’s log: WhatsApp → Linked devices → Link a device.',
      );
    }
    if (update.connection === 'open') {
      this.#connected = true;
      this.#attempt = 0;
      this.#opts.onState('connected', null);
      return;
    }
    if (update.connection !== 'close') return;

    this.#connected = false;
    this.#sock = null;
    if (this.#stopped) return;
    const action = onClose(statusCode(update.lastDisconnect?.error), {
      registered: Boolean(sock.authState.creds.registered),
      attempt: this.#attempt++,
    });
    this.#opts.onState(action.state, action.detail);
    if (action.kind === 'stop') {
      if (action.clearAuth) await clearDir(this.#opts.authDir);
      this.#opts.onStop?.(action.detail);
      return;
    }
    this.#scheduleConnect(action.delayMs);
  }

  #scheduleConnect(delayMs: number): void {
    this.#retry = setTimeout(() => {
      this.#connect().catch((err: unknown) => {
        this.#opts.logger.error({ err }, 'could not open a WhatsApp connection');
        this.#opts.onState('reconnecting', 'Could not start a connection; retrying in 1 minute');
        this.#scheduleConnect(60_000);
      });
    }, delayMs);
  }

  #open(): WASocket {
    if (!this.#sock || !this.#connected) throw new Error('WhatsApp is not connected');
    return this.#sock;
  }

  async typing(jid: string, ms: number): Promise<void> {
    const sock = this.#open();
    await sock.sendPresenceUpdate('composing', jid);
    await sleep(ms);
    await sock.sendPresenceUpdate('paused', jid);
  }

  async send(jid: string, text: string): Promise<void> {
    const msg = await this.#open().sendMessage(jid, { text });
    if (msg?.key.id && msg.message) {
      this.#sent.set(msg.key.id, msg.message);
      for (const id of this.#sent.keys()) {
        if (this.#sent.size <= 20) break;
        this.#sent.delete(id);
      }
    }
  }

  async groups(): Promise<GroupInfo[]> {
    const all = await this.#open().groupFetchAllParticipating();
    return Object.values(all)
      .map((g) => ({ id: g.id, subject: g.subject, size: g.participants.length }))
      .sort((a, b) => a.subject.localeCompare(b.subject));
  }

  /** Closes the connection without logging out: the linked device stays valid. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#retry) clearTimeout(this.#retry);
    const sock = this.#sock;
    this.#sock = null;
    this.#connected = false;
    await sock?.end(undefined);
  }
}

function statusCode(err: unknown): number | undefined {
  return (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
}

/** WhatsApp turns away outdated web clients: use the current version when it can be read. */
async function currentVersion(log: Logger): Promise<WAVersion | undefined> {
  try {
    const { version, error } = await fetchLatestBaileysVersion();
    if (error) throw error;
    return version;
  } catch (err) {
    log.warn({ err }, 'could not read the current WhatsApp Web version; using the built-in one');
    return undefined;
  }
}

/** Empties the session folder (it may be a mounted volume, so the folder itself stays). */
async function clearDir(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(names.map((n) => rm(path.join(dir, n), { recursive: true, force: true })));
}
