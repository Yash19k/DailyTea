import { getBotStatus, llmUsageView, recentJobRuns, adminSources } from '@techpulse/core/admin';
import { getSetting } from '@techpulse/core/settings';
import { handle } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/status → everything /admin shows: sources health, LLM usage, the last
 * 50 job runs, the bot and the ranking weights. For scripts (Bearer ADMIN_TOKEN).
 */
export async function GET(req: Request) {
  return handle('admin.status', async () => {
    requireAdmin(req);
    const [sources, usage, jobs, bot, weights] = await Promise.all([
      adminSources(),
      llmUsageView(),
      recentJobRuns(50),
      getBotStatus(),
      getSetting('ranking_weights'),
    ]);
    return Response.json(
      { sources, usage, jobs, bot, weights },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  });
}
