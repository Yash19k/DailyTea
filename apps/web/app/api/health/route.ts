import { getDb } from '@techpulse/core/db';
import { getLogger } from '@techpulse/core/util';
import { sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

/** Liveness + DB reachability (used by uptime checks and the deploy smoke test). */
export async function GET() {
  const started = Date.now();
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: 'up', ms: Date.now() - started });
  } catch (err) {
    getLogger('api.health').error({ err }, 'health check: database unreachable');
    return Response.json(
      { ok: false, db: 'down', error: { code: 'db_unavailable', message: 'Database unreachable' } },
      { status: 503 },
    );
  }
}
