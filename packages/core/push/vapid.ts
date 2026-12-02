import { generateVAPIDKeys } from 'web-push';

/** Fresh VAPID key pair for Web Push (url-safe base64). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  return generateVAPIDKeys();
}
