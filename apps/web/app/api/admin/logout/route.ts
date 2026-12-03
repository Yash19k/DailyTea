import { z } from 'zod';
import { handle } from '@/lib/api';
import { adminCookieHeader } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

/** POST /api/admin/logout {} → 200, clearing the session cookie. */
export async function POST(req: Request) {
  return handle('admin.logout', async () => {
    await readJson(req, z.object({}));
    return Response.json(
      { ok: true },
      { headers: { 'Set-Cookie': adminCookieHeader('', 0), 'Cache-Control': 'no-store' } },
    );
  });
}
