import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * What the bot sent, on its data volume. The site knows what was posted too, but a message
 * can go out while marking it fails (network): the ledger makes sure a retry only marks it
 * and never sends it twice.
 */
interface LedgerData {
  /** Digest date (the site's IST date) → when it was sent, and when the site recorded it. */
  digests: Record<string, { sentAt: string; markedAt: string | null }>;
  /** Local date → the breaking story sent that day (max 1 a day). */
  breaking: Record<string, { storyId: string; sentAt: string; markedAt: string | null }>;
}

const KEEP = 60;

export class Ledger {
  readonly #file: string;
  #data: LedgerData;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.#file = path.join(dir, 'ledger.json');
    this.#data = Ledger.#read(this.#file);
  }

  static #read(file: string): LedgerData {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<LedgerData>;
      return { digests: parsed.digests ?? {}, breaking: parsed.breaking ?? {} };
    } catch {
      return { digests: {}, breaking: {} };
    }
  }

  digest(date: string): { sentAt: string; markedAt: string | null } | null {
    return this.#data.digests[date] ?? null;
  }

  recordDigestSent(date: string, at: Date): void {
    this.#data.digests[date] = { sentAt: at.toISOString(), markedAt: null };
    this.#save();
  }

  recordDigestMarked(date: string, at: Date): void {
    const entry = this.#data.digests[date];
    if (!entry) return;
    entry.markedAt = at.toISOString();
    this.#save();
  }

  /** The newest digest date the bot sent. */
  lastDigestDate(): string | null {
    return Object.keys(this.#data.digests).sort().at(-1) ?? null;
  }

  breakingOn(date: string): { storyId: string; markedAt: string | null } | null {
    return this.#data.breaking[date] ?? null;
  }

  breakingSent(storyId: string): boolean {
    return Object.values(this.#data.breaking).some((b) => b.storyId === storyId);
  }

  recordBreakingSent(date: string, storyId: string, at: Date): void {
    this.#data.breaking[date] = { storyId, sentAt: at.toISOString(), markedAt: null };
    this.#save();
  }

  recordBreakingMarked(storyId: string, at: Date): void {
    for (const entry of Object.values(this.#data.breaking)) {
      if (entry.storyId === storyId) entry.markedAt = at.toISOString();
    }
    this.#save();
  }

  #save(): void {
    const trim = <T>(record: Record<string, T>) =>
      Object.fromEntries(Object.entries(record).sort().slice(-KEEP));
    this.#data = { digests: trim(this.#data.digests), breaking: trim(this.#data.breaking) };
    // Write, then rename: a crash mid-write never leaves half a file.
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.#data, null, 2)}\n`);
    renameSync(tmp, this.#file);
  }
}
