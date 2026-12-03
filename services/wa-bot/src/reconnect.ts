import type { BotState } from './api.ts';

/**
 * What to do when the WhatsApp connection closes, by Baileys' DisconnectReason code (the
 * values are checked against the library in reconnect.test.ts).
 */
export const CLOSE_CODES = {
  loggedOut: 401,
  forbidden: 403,
  /** Also `connectionLost`, and "QR refs attempts ended" before the device is linked. */
  timedOut: 408,
  multideviceMismatch: 411,
  connectionClosed: 428,
  connectionReplaced: 440,
  badSession: 500,
  unavailableService: 503,
  restartRequired: 515,
} as const;

export type CloseAction =
  | { kind: 'reconnect'; delayMs: number; state: BotState; detail: string }
  /** Needs a person (re-link, or restart to show a new QR): stay connected to nothing. */
  | { kind: 'stop'; state: BotState; detail: string; clearAuth: boolean };

const MAX_BACKOFF_MS = 5 * 60_000;

export function onClose(
  code: number | undefined,
  ctx: { registered: boolean; attempt: number },
): CloseAction {
  switch (code) {
    case CLOSE_CODES.loggedOut:
      return {
        kind: 'stop',
        state: 'logged_out',
        detail: 'Logged out on the phone. Restart the bot and scan the new QR.',
        clearAuth: true,
      };
    case CLOSE_CODES.forbidden:
      return {
        kind: 'stop',
        state: 'logged_out',
        detail: 'WhatsApp refused this account (403). Check the phone before relinking.',
        clearAuth: false,
      };
    case CLOSE_CODES.restartRequired:
      // Normal right after linking: WhatsApp wants a fresh connection.
      return { kind: 'reconnect', delayMs: 0, state: 'starting', detail: 'Linked; reconnecting' };
    case CLOSE_CODES.connectionReplaced:
      // Another connection with this login (e.g. `wa-bot:groups`): don't fight over it.
      return {
        kind: 'reconnect',
        delayMs: 10 * 60_000,
        state: 'reconnecting',
        detail: 'Another session took over this login; retrying in 10 minutes',
      };
  }
  if (!ctx.registered && code === CLOSE_CODES.timedOut) {
    return {
      kind: 'stop',
      state: 'qr',
      detail: 'Nobody scanned the QR in time. Restart the bot to show a new one.',
      clearAuth: false,
    };
  }
  const delayMs = Math.min(MAX_BACKOFF_MS, 2_000 * 2 ** Math.min(ctx.attempt, 10));
  return {
    kind: 'reconnect',
    delayMs,
    state: 'reconnecting',
    detail: `Connection closed (${code ?? 'no code'}); retrying in ${Math.round(delayMs / 1000)} s`,
  };
}
