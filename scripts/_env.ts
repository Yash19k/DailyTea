/**
 * Import this FIRST in every script: loads <root>/.env.local and switches the core
 * logger to a human-readable stream. (ESM evaluates imports in order, so env is in
 * place before any core module reads it.)
 */
import pretty from 'pino-pretty';
import { configureLogger, loadLocalEnv } from '@techpulse/core/util';

// `pnpm prod …` has already loaded production config from SSM: .env.local must not fill gaps.
if (process.env.TECHPULSE_PROD !== '1') loadLocalEnv();

configureLogger(
  pretty({ colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,app', sync: true }),
  process.env.LOG_LEVEL || 'info',
);
