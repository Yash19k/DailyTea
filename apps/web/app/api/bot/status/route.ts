import { botReportSchema, recordBotStatus } from '@techpulse/core/admin';
import { handle } from '@/lib/api';
import { requireCaller } from '@/lib/auth';
import { readJson } from '@/lib/request';

export const dynamic = 'force-dynamic';

/**
 * POST /api/bot/status {state, detail?, lastPostedDate?, groupConfigured?, version?}
 * (BOT_TOKEN): the WhatsApp bot's heartbeat. The first `logged_out` report pushes the
 * admin's devices: "WhatsApp bot logged out. Re-scan the QR." (SPEC §10.3).
 */
export async function POST(req: Request) {
  return handle('bot.status', async () => {
    requireCaller(req, ['bot', 'admin']);
    const report = await readJson(req, botReportSchema);
    const { status, pushed } = await recordBotStatus(report);
    return Response.json({ status, pushed }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
