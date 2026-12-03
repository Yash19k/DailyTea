import { ADMIN_ACTION_INFO, type AdminAction } from '@techpulse/core/shared';
import { z } from 'zod';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { triggerAction } from '@/lib/admin-jobs';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

const Body = z.object({
  action: z.enum(Object.keys(ADMIN_ACTION_INFO) as [AdminAction, ...AdminAction[]]),
});

/**
 * POST /api/admin/run {action} → 202 {action, mode, jobs}: Run ingest now, Rebuild Top 5,
 * Rebuild digest, Regenerate quiz, Re-rank. The job log shows how it went.
 */
export async function POST(req: Request) {
  return handle('admin.run', async () => {
    requireAdmin(req);
    const { action } = await readJson(req, Body);
    const result = await triggerAction(action);
    return Response.json(result, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  });
}
