import { purgeByNickname } from '@techpulse/core/group';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z
  .object({
    nickname: z.string().trim().min(1).max(40),
    reactions: z.boolean().default(true),
    shares: z.boolean().default(true),
  })
  .refine((b) => b.reactions || b.shares, 'Pick reactions, shares or both');

/** POST /api/admin/purge {nickname, reactions, shares} → 200 {reactions, shares} removed. */
export async function POST(req: Request) {
  return handle('admin.purge', async () => {
    requireAdmin(req);
    const body = await readJson(req, Body);
    const removed = await purgeByNickname(body.nickname, {
      reactions: body.reactions,
      shares: body.shares,
    });
    return Response.json(removed, { headers: { 'Cache-Control': 'no-store' } });
  });
}
