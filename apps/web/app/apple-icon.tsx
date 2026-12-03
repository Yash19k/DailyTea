import { iconImage } from '@/lib/icon-image';

/** The iOS home-screen icon (Add to Home Screen is how iOS gets web push). */
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return iconImage(180, true);
}
