import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Ledger } from './ledger.ts';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wa-bot-ledger-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const AT = new Date('2026-12-03T03:01:00Z');

describe('Ledger', () => {
  it('remembers sends across restarts', () => {
    const dir = tempDir();
    const ledger = new Ledger(dir);
    expect(ledger.digest('2026-12-03')).toBeNull();
    ledger.recordDigestSent('2026-12-03', AT);
    ledger.recordBreakingSent('2026-12-03', 'story-1', AT);

    const reopened = new Ledger(dir);
    expect(reopened.digest('2026-12-03')).toEqual({ sentAt: AT.toISOString(), markedAt: null });
    expect(reopened.breakingOn('2026-12-03')).toMatchObject({ storyId: 'story-1', markedAt: null });
    expect(reopened.breakingSent('story-1')).toBe(true);
    expect(reopened.breakingSent('story-2')).toBe(false);

    reopened.recordDigestMarked('2026-12-03', AT);
    reopened.recordBreakingMarked('story-1', AT);
    const again = new Ledger(dir);
    expect(again.digest('2026-12-03')?.markedAt).toBe(AT.toISOString());
    expect(again.breakingOn('2026-12-03')?.markedAt).toBe(AT.toISOString());
  });

  it('keeps the last 60 days and starts fresh from a damaged file', () => {
    const dir = tempDir();
    const ledger = new Ledger(dir);
    for (let d = 1; d <= 70; d++) {
      const date = new Date(Date.UTC(2026, 9, d)).toISOString().slice(0, 10);
      ledger.recordDigestSent(date, AT);
    }
    expect(ledger.lastDigestDate()).toBe('2026-12-09');
    const saved = JSON.parse(readFileSync(path.join(dir, 'ledger.json'), 'utf8')) as {
      digests: object;
    };
    expect(Object.keys(saved.digests)).toHaveLength(60);

    const broken = tempDir();
    writeFileSync(path.join(broken, 'ledger.json'), '{ not json');
    const fresh = new Ledger(broken);
    expect(fresh.lastDigestDate()).toBeNull();
    fresh.recordDigestSent('2026-12-03', AT);
    expect(new Ledger(broken).lastDigestDate()).toBe('2026-12-03');
  });
});
