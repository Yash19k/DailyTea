import type { SummaryMode } from './domain';

/** What the Summarize panel shows (SPEC §7). Client-safe types and labels. */

export interface TldrContent {
  bullets: string[];
  bottomLine: string;
}

export interface SimpleContent {
  text: string;
}

export interface WhyContent {
  industry: string;
  developers: string;
  watchNext: string;
}

export interface TermsContent {
  terms: Array<{ term: string; definition: string }>;
}

export interface WhatsAppContent {
  /** 2–3 plain lines; the share formatter adds the WhatsApp formatting around them. */
  lines: string[];
}

export interface SummaryContentMap {
  tldr: TldrContent;
  simple: SimpleContent;
  why: WhyContent;
  terms: TermsContent;
  whatsapp: WhatsAppContent;
}

/** `headline`: no article text could be read, so the model saw only headlines and excerpts. */
export type SummaryBasis = 'articles' | 'headline';

/** A generated, cached summary. */
export type AiSummary = {
  [M in SummaryMode]: {
    kind: 'ai';
    mode: M;
    content: SummaryContentMap[M];
    basis: SummaryBasis;
    model: string;
    createdAt: string;
  };
}[SummaryMode];

/** The fallback when no AI summary can be made: the article's lead sentences or the excerpt. */
export interface ExcerptSummary {
  kind: 'excerpt';
  mode: SummaryMode;
  text: string;
}

export type SummaryView = AiSummary | ExcerptSummary;

/** Modes offered in the Summarize panel (the WhatsApp blurb only feeds the share button). */
export const PANEL_SUMMARY_MODES = ['tldr', 'simple', 'why', 'terms'] as const;
export type PanelSummaryMode = (typeof PANEL_SUMMARY_MODES)[number];

export const SUMMARY_TAB_LABELS: Record<PanelSummaryMode, string> = {
  tldr: 'TL;DR',
  simple: 'Simple',
  why: 'Why it matters',
  terms: 'Key terms',
};

export const AI_SUMMARY_LABEL = 'AI summary · can contain mistakes · read the original';
export const EXCERPT_SUMMARY_LABEL = 'Quick excerpt: AI summary unavailable right now';
export const HEADLINE_ONLY_NOTE = 'Based on the headline and excerpt only:';

export const WHY_LABELS: Record<keyof WhyContent, string> = {
  industry: 'For the industry',
  developers: 'For developers and students',
  watchNext: 'What to watch next',
};
