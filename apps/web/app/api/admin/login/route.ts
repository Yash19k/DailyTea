import { enforceRateLimit } from '@techpulse/core/group';
import { UnauthorizedError } from '@techpulse/core/util';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { adminCookieHeader, createAdminSession, isAdminToken } from '@/lib/auth';
import { readJson, requester } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({ token: z.string().trim().min(1).max(500) });

/**
 * POST /api/admin/login {token} → 200 + the httpOnly session cookie (SPEC §11.7).
 * Attempts are rate-limited per device and IP.
 */
export async function POST(req: Request) {
  return handle('admin.login', async () => {
    const body = await readJson(req, Body);
    await enforceRateLimit('admin-login', requester(req));
    if (!isAdminToken(body.token)) throw new UnauthorizedError('That token isn’t right.');
    const session = createAdminSession();
    return Response.json(
      { ok: true },
      {
        headers: {
          'Set-Cookie': adminCookieHeader(session.value, session.maxAge),
          'Cache-Control': 'no-store',
        },
      },
    );
  });
}
