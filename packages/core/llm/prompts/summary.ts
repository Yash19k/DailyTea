import { z } from 'zod';
import type { SummaryMode } from '../../shared/domain';
import type { SummaryContentMap } from '../../shared/summary';

/** SPEC §7: the five summary modes, their JSON shapes and the grounding rules. */

export const SUMMARY_SYSTEM = `You summarize tech news for Indian computer-science students who share stories in a WhatsApp group.
Rules:
- Use only facts stated in the provided material. Add no background knowledge, numbers, names or claims that it does not contain.
- If the sources disagree, say so briefly.
- No speculation, no hype, no marketing language. Plain English, short sentences.
- Output JSON only, matching the requested schema.`;

export interface SummaryArticle {
  outlet: string;
  title: string;
  text: string;
}

export interface SummaryInput {
  title: string;
  /** Every covering outlet with its headline. */
  coverage: Array<{ outlet: string; title: string }>;
  /** Extracted text of the 1–3 best member articles (deduplicated, trimmed to the budget). */
  articles: SummaryArticle[];
  /** Feed excerpts, used when no article text could be read. */
  excerpts: string[];
}

const line = z.string().trim().min(1);

export const SUMMARY_SCHEMAS = {
  tldr: z.object({ bullets: z.array(line).min(2).max(4), bottom_line: line }),
  simple: z.object({ text: line }),
  why: z.object({ industry: line, developers: line, watch_next: line }),
  terms: z.object({
    terms: z.array(z.object({ term: line, definition: line })).max(8),
  }),
  whatsapp: z.object({ lines: z.array(line).min(1).max(4) }),
} satisfies Record<SummaryMode, z.ZodType>;

export type SummaryReply<M extends SummaryMode> = z.infer<(typeof SUMMARY_SCHEMAS)[M]>;

const TASKS: Record<SummaryMode, string> = {
  tldr: `Write a TL;DR: exactly 3 bullets of at most 20 words each (the key facts, most important first), then a one-line "bottom_line" of at most 20 words saying what it means.
JSON: {"bullets": ["…", "…", "…"], "bottom_line": "…"}`,
  simple: `Explain this story to a first-year student who is new to the topic, in at most 120 words. Plain English. You may use one analogy. Define any jargon inline, in a few words. No hype.
JSON: {"text": "…"}`,
  why: `Explain why this story matters, in three short points of at most 30 words each: for the tech industry, for developers and students, and what to watch next.
JSON: {"industry": "…", "developers": "…", "watch_next": "…"}`,
  terms: `List up to 5 technical or domain terms that appear word for word in the material and that a student might not know (skip common words and company names). Give each a one-line definition of at most 20 words. Return fewer terms, or none, rather than terms that do not appear.
JSON: {"terms": [{"term": "…", "definition": "…"}]}`,
  whatsapp: `Write a 2–3 line blurb to post in a WhatsApp group of CS students. It goes right under the headline, so don't repeat it: line 1 gives the key detail the headline leaves out, the rest say why it is interesting. At most 25 words per line. Plain text: no emojis, hashtags, links or formatting characters.
JSON: {"lines": ["…", "…"]}`,
};

const ARTICLE_TOTAL_CHARS = 24_000; // ≈ 6k tokens (SPEC §7.2)

export function summaryPrompt(mode: SummaryMode, input: SummaryInput): string {
  const coverage = input.coverage
    .slice(0, 12)
    .map((c) => `- ${c.outlet}: ${c.title}`)
    .join('\n');
  let budget = ARTICLE_TOTAL_CHARS;
  const articles = input.articles
    .map((a) => {
      const text = a.text.slice(0, Math.max(0, budget));
      budget -= text.length;
      return text
        ? `<article outlet="${a.outlet}" title="${a.title.replace(/"/g, "'")}">\n${text}\n</article>`
        : '';
    })
    .filter(Boolean)
    .join('\n\n');
  const material = articles
    ? articles
    : `Only the headlines and feed excerpts are available (no article text). Summarize only what they state and keep it short.\n<excerpts>\n${input.excerpts.join('\n') || '(none)'}\n</excerpts>`;

  return `<mode>${mode}</mode>
Story: ${input.title}
Covered by:
${coverage}

${material}

${TASKS[mode]}`;
}

// ── post-processing (length limits are enforced here rather than by retrying) ──

const clipWords = (text: string, max: number): string => {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  return words.length <= max ? words.join(' ') : `${words.slice(0, max).join(' ')}…`;
};

/** At most `max` words, cut after the last full sentence that fits when there is one. */
function clipSentences(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.split(' ').length <= max) return clean;
  const sentences = clean.split(/(?<=[.!?])\s+/);
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.split(' ').length > max) break;
    out = next;
  }
  return out || clipWords(clean, max);
}

const normalizeForSearch = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');

/** Shapes a validated reply into stored content, enforcing the SPEC §7.1 limits. */
export function toSummaryContent<M extends SummaryMode>(
  mode: M,
  reply: SummaryReply<M>,
  input: SummaryInput,
): SummaryContentMap[M] {
  switch (mode) {
    case 'tldr': {
      const r = reply as SummaryReply<'tldr'>;
      const content: SummaryContentMap['tldr'] = {
        bullets: r.bullets.slice(0, 3).map((b) => clipWords(b.replace(/^[-•*]\s*/, ''), 20)),
        bottomLine: clipWords(r.bottom_line.replace(/^bottom line:\s*/i, ''), 25),
      };
      return content as SummaryContentMap[M];
    }
    case 'simple': {
      const r = reply as SummaryReply<'simple'>;
      return { text: clipSentences(r.text, 120) } as SummaryContentMap[M];
    }
    case 'why': {
      const r = reply as SummaryReply<'why'>;
      const content: SummaryContentMap['why'] = {
        industry: clipWords(r.industry, 35),
        developers: clipWords(r.developers, 35),
        watchNext: clipWords(r.watch_next, 35),
      };
      return content as SummaryContentMap[M];
    }
    case 'terms': {
      const r = reply as SummaryReply<'terms'>;
      const haystack = normalizeForSearch(
        [
          input.title,
          ...input.coverage.map((c) => c.title),
          ...input.articles.map((a) => a.text),
          ...input.excerpts,
        ].join('\n'),
      );
      const seen = new Set<string>();
      const terms = r.terms
        .filter((t) => {
          const key = normalizeForSearch(t.term.trim());
          if (!key || seen.has(key) || !haystack.includes(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 5)
        .map((t) => ({ term: t.term.trim(), definition: clipWords(t.definition, 25) }));
      return { terms } as SummaryContentMap[M];
    }
    case 'whatsapp': {
      const r = reply as SummaryReply<'whatsapp'>;
      const lines = r.lines
        .map((l) => clipWords(l.replace(/[*_~`#]/g, '').replace(/https?:\/\/\S+/g, ''), 25))
        .filter((l) => l.replace(/…$/, '').trim())
        .slice(0, 3);
      return { lines } as SummaryContentMap[M];
    }
    default:
      throw new Error(`unknown summary mode ${String(mode)}`);
  }
}

/** Output budget per mode (thinking tokens count against it on some models). */
export const SUMMARY_MAX_OUTPUT_TOKENS = 2_048;
