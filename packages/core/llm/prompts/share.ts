import { z } from 'zod';
import { restatesHeadline } from '../../pipeline/lexical';

/** SPEC §6.3 step 2: one batched share-worthiness call per picker run (LLM_MODEL_FAST). */

export const SHARE_AUDIENCE =
  'a WhatsApp group of Indian CS undergrads (2nd–3rd year) into AI, cloud/AWS, dev tools and startups. They want things that are genuinely new, matter, and spark discussion. Not ads, minor version bumps, listicles, rumor-only or stock-price chatter.';

export const SHARE_SYSTEM = `You choose tech news worth sharing with ${SHARE_AUDIENCE}
Score each story honestly against that audience. Output JSON only.`;

export interface ShareInput {
  /** Short id local to the batch ("1".."30"), mapped back by the caller. */
  id: string;
  title: string;
  category: string;
  sources: number;
  excerpt: string;
}

const score = z.number().min(0).max(10);

export const ShareItemSchema = z.object({
  id: z.coerce.string(),
  novelty: score,
  impact: score,
  talkability: score,
  relevance: score,
  hook: z.string().trim().default(''),
  skip_reason: z.string().trim().nullable().default(null),
});
export type ShareItem = z.infer<typeof ShareItemSchema>;
export const ShareResponseSchema = z.array(ShareItemSchema);

export function sharePrompt(items: readonly ShareInput[]): string {
  return `Rate each story for the group. Return a JSON array with exactly one object per story, using the same "id".

Fields (0–10 each):
- novelty: is it genuinely new (a launch, result or event), not a rehash or a minor update?
- impact: does it matter for the industry, developers or students?
- talkability: would it spark discussion in the group?
- relevance: does it fit their interests (AI, cloud/AWS, dev tools, startups, Indian tech)?
- hook: one line of at most 14 words that makes them want to read it. It sits right under the headline, so don't rephrase the headline: add what it leaves out (a key detail from the excerpt, or why it matters to them). Curious but not clickbait, factual, no emojis.
- skip_reason: null, or a few words if it should not be shared at all (ad, minor version bump, listicle, rumor only, stock-price chatter, not tech).

<items>
${JSON.stringify(items)}
</items>`;
}

const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu;

/**
 * The hook as stored: no emojis or formatting, at most 14 words; null when empty or when it
 * only rephrases `headline`.
 */
export function cleanHook(hook: string, headline?: string): string | null {
  if (headline && restatesHeadline(hook, headline)) return null;
  const words = hook
    .replace(EMOJI, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return null;
  return words.length <= 14 ? words.join(' ') : `${words.slice(0, 14).join(' ')}…`;
}
