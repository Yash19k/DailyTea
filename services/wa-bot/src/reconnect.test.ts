import { DisconnectReason } from 'baileys';
import { describe, expect, it } from 'vitest';
import { CLOSE_CODES, onClose } from './reconnect.ts';

describe('onClose', () => {
  it("uses Baileys' own disconnect codes", () => {
    for (const [name, code] of Object.entries(CLOSE_CODES)) {
      expect(DisconnectReason[name as keyof typeof DisconnectReason], name).toBe(code);
    }
    expect(DisconnectReason.connectionLost).toBe(CLOSE_CODES.timedOut);
  });

  it('stops and forgets the session when logged out on the phone', () => {
    expect(onClose(401, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'stop',
      state: 'logged_out',
      clearAuth: true,
    });
    expect(onClose(403, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'stop',
      state: 'logged_out',
      clearAuth: false,
    });
  });

  it('reconnects at once after linking, and politely when replaced', () => {
    expect(onClose(515, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'reconnect',
      delayMs: 0,
    });
    expect(onClose(440, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'reconnect',
      delayMs: 600_000,
    });
  });

  it('stops when nobody scanned the QR, but retries a lost connection', () => {
    expect(onClose(408, { registered: false, attempt: 0 })).toMatchObject({
      kind: 'stop',
      state: 'qr',
    });
    expect(onClose(408, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'reconnect',
      state: 'reconnecting',
      delayMs: 2_000,
    });
  });

  it('backs off exponentially up to 5 minutes', () => {
    const delays = [0, 1, 2, 3, 7, 8, 20].map(
      (attempt) => (onClose(428, { registered: true, attempt }) as { delayMs: number }).delayMs,
    );
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000, 256_000, 300_000, 300_000]);
    expect(onClose(undefined, { registered: true, attempt: 0 })).toMatchObject({
      kind: 'reconnect',
    });
  });
});
