/**
 * WhatsApp message formatting (SPEC §9): the single-story message, the daily digest
 * (≤ 1,500 characters), marker escaping and wa.me links. The code lives in `shared/` so
 * client components can build messages inside the tap that opens WhatsApp.
 */
export {
  DIGEST_MAX_CHARS,
  digestText,
  escapeWhatsApp,
  escapeWhatsAppLines,
  shareLink,
  storyShareText,
  WA_ME,
  waMeUrl,
  type DigestShareInput,
  type DigestShareItem,
  type StoryShareInput,
} from '../shared/whatsapp';
