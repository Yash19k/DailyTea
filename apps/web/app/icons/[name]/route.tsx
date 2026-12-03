import { iconImage } from '@/lib/icon-image';

/** PNG app icons for the manifest and push notifications (no binary files in the repo). */

const ICONS: Record<string, { size: number; maskable: boolean }> = {
  'icon-192.png': { size: 192, maskable: false },
  'icon-512.png': { size: 512, maskable: false },
  'maskable-512.png': { size: 512, maskable: true },
  'badge-96.png': { size: 96, maskable: false },
};

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const icon = ICONS[(await ctx.params).name];
  if (!icon) return new Response('Not found', { status: 404 });
  return iconImage(icon.size, icon.maskable);
}
