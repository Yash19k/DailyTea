import pino, { type DestinationStream, type Logger } from 'pino';

function create(dest?: DestinationStream): Logger {
  return pino(
    {
      level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
      base: { app: 'techpulse' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: {
        paths: [
          'password',
          'apiKey',
          'token',
          '*.password',
          '*.apiKey',
          '*.token',
          'headers.authorization',
          'req.headers.authorization',
          'req.headers.cookie',
        ],
        censor: '[redacted]',
      },
    },
    dest,
  );
}

/**
 * JSON logger (pino). ESM live binding: `configureLogger` swaps it for every importer,
 * so create children inside functions (`getLogger('x')`), not at module top level.
 */
export let logger: Logger = create();

export function configureLogger(dest?: DestinationStream, level?: string): void {
  logger = create(dest);
  if (level) logger.level = level;
}

export function getLogger(module: string, bindings: Record<string, unknown> = {}): Logger {
  return logger.child({ module, ...bindings });
}
