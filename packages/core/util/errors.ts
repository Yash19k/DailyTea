/** Error types with an HTTP-ish status and a stable machine code (API error shape). */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 500,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super('not_found', message, 404);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Invalid request', details?: unknown) {
    super('bad_request', message, 400, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super('unauthorized', message, 401);
  }
}

export class RateLimitError extends AppError {
  constructor(
    message = 'Too many requests',
    public readonly retryAfterSec?: number,
  ) {
    super('rate_limited', message, 429);
  }
}

export type LLMUnavailableReason =
  'no_provider' | 'cap_reached' | 'quota' | 'error' | 'invalid_output';

/** Thrown by the LLM layer when callers should use their fallback path. */
export class LLMUnavailableError extends AppError {
  constructor(
    public readonly reason: LLMUnavailableReason,
    message: string,
    public readonly cause_?: unknown,
  ) {
    super('llm_unavailable', message, 503);
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/** Short single-line form for DB columns (source_runs.error etc.). */
export function errorSummary(e: unknown, max = 500): string {
  const msg = errorMessage(e).replace(/\s+/g, ' ').trim();
  return msg.length > max ? `${msg.slice(0, max - 1)}…` : msg;
}
