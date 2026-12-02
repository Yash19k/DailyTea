import { embedTexts, type EmbedOutcome } from '../llm/client';

/** SPEC §5.3: `title + "\n" + excerpt` (or the first 500 chars of the content). */
export function embeddingText(a: {
  title: string;
  excerpt: string | null;
  contentText: string | null;
}): string {
  const body = a.excerpt?.trim() || a.contentText?.slice(0, 500).trim() || '';
  return body ? `${a.title.trim()}\n${body}` : a.title.trim();
}

/** Embeds articles in batches; entries are null where embedding was unavailable. */
export async function embedArticles<
  T extends { id: number; title: string; excerpt: string | null; contentText: string | null },
>(
  rows: readonly T[],
  now?: Date,
): Promise<{ byId: Map<number, number[] | null>; outcome: EmbedOutcome }> {
  const outcome = await embedTexts(rows.map(embeddingText), { now });
  const byId = new Map<number, number[] | null>();
  rows.forEach((r, i) => byId.set(r.id, outcome.vectors[i] ?? null));
  return { byId, outcome };
}
