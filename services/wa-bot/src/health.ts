import { createServer, type Server } from 'node:http';
import type { BotState } from './api.ts';
import type { Log } from './poster.ts';

export interface Health {
  state: BotState | 'disabled';
  since: string;
  detail: string | null;
  groupConfigured: boolean;
  lastPostedDate: string | null;
  version: string;
}

/**
 * GET /health → 200 while connected (or switched off on purpose), 503 otherwise, with the
 * state as JSON. Docker's HEALTHCHECK uses it; compose publishes it on 127.0.0.1 only.
 */
export function startHealthServer(opts: {
  host: string;
  port: number;
  health: () => Health;
  log: Log;
}): Server {
  const server = createServer((req, res) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET' || pathname !== '/health') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"not found"}');
      return;
    }
    const health = opts.health();
    const ok = health.state === 'connected' || health.state === 'disabled';
    res.writeHead(ok ? 200 : 503, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok, ...health }));
  });
  server.listen(opts.port, opts.host, () =>
    opts.log.info({ host: opts.host, port: opts.port }, 'health endpoint: GET /health'),
  );
  return server;
}
