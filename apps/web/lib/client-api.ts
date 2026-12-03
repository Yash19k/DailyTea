import { identityHeaders } from './device';

/** Browser-side API calls with the device identity attached. */

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** POSTs JSON; an error response becomes an ApiRequestError carrying the server's message. */
export function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return sendJson<T>('POST', url, body, signal);
}

/** Sends JSON with any method (PATCH, PUT, DELETE…); errors as for postJson. */
export async function sendJson<T>(
  method: string,
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...identityHeaders() },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiRequestError(
      data?.error?.message ?? `Request failed (${res.status})`,
      res.status,
      data?.error?.code ?? 'error',
    );
  }
  return (await res.json()) as T;
}
