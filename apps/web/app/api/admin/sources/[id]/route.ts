import { sourcePatchSchema, updateSource } from '@techpulse/core/admin';
import { ValidationError } from '@techpulse/core/util';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/sources/[id] {enabled?, weight?} → 200 {id, enabled, weight}. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('admin.source', async () => {
    requireAdmin(req);
    const id = Number((await ctx.params).id);
    if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError('Bad source id');
    const patch = await readJson(req, sourcePatchSchema);
    const source = await updateSource(id, patch);
    return Response.json(source, { headers: { 'Cache-Control': 'no-store' } });
  });
}
