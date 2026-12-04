import { z } from 'zod';
import { CATEGORIES } from '../../shared/categories';

/** SPEC §5.5: batched classification + entity extraction (LLM_MODEL_FAST, ≤20 per call). */

export const CLASSIFY_BATCH_SIZE = 20;

export interface ClassifyInput {
  /** Short id local to the batch ("1".."20"); mapped back to cluster UUIDs by the caller. */
  id: string;
  title: string;
  excerpt: string;
  sources: string[];
  default_category: string;
}

export const ClassifyItemSchema = z.object({
  id: z.string(),
  category: z.enum(CATEGORIES),
  tags: z.array(z.string()).max(5).default([]),
  entities: z.array(z.string()).max(10).default([]),
  is_tech_relevant: z.boolean(),
  is_promotional: z.boolean(),
  low_signal: z.boolean(),
  importance: z.number().int().min(1).max(5).default(3),
});
export type ClassifyItem = z.infer<typeof ClassifyItemSchema>;
export const ClassifyResponseSchema = z.array(ClassifyItemSchema);

export const CLASSIFY_SYSTEM = `You label tech news stories for a news radar read by Indian computer-science students.
Be precise and conservative. Output JSON only.`;

const CATEGORY_GUIDE = `- "AI & LLMs": AI models, AI products and features, AI companies and labs, AI safety
- "Research": papers, benchmarks, academic or lab research results
- "Big Tech": Apple, Google, Meta, Microsoft, Amazon etc. corporate/product news that is not mainly AI
- "Startups & Funding": funding rounds, acquisitions, IPOs, startup launches, layoffs at startups
- "Dev Tools & Open Source": languages, frameworks, libraries, developer tools, GitHub repos, open-source releases
- "Cloud & AWS": cloud platforms and services, AWS launches, data centers, infrastructure
- "Security": breaches, vulnerabilities, malware, cyberattacks, privacy incidents
- "Gadgets & Hardware": chips, semiconductors, phones, laptops, devices, robotics hardware
- "India Tech": tech, startups, telecom or digital policy where India is the main subject
- "Policy & Regulation": laws, regulation, antitrust, lawsuits and courts, government tech policy (outside India)`;

export function classifyPrompt(items: readonly ClassifyInput[]): string {
  return `Classify each story below. Return a JSON array with exactly one object per story, using the same "id".

Fields:
- category: exactly one of:
${CATEGORY_GUIDE}
- tags: 1-3 short lowercase tags such as "model release", "funding", "acquisition", "open source", "outage", "lawsuit", "layoffs", "benchmark", "product launch", "vulnerability".
- entities: up to 6 named companies, products, models, people or organizations, in canonical form (e.g. "OpenAI", "GPT-5", "Google DeepMind", "Sam Altman", "Nvidia"). No generic words.
- is_tech_relevant: false only when the story is not about technology at all (sports, celebrity, general politics or finance with no tech angle).
- is_promotional: true for sponsored posts, deals and discounts, marketing, webinars or listicles that sell something.
- low_signal: true for minor items: regional availability, small feature tweaks, routine announcements, basic how-tos, opinion fluff.
- importance: how significant the story is for people following AI and tech, from 1 to 5:
  5 = industry-shaping: a frontier model or flagship product launch by a major lab or Big Tech company, a deal or funding round of $1B+, a breach or outage affecting millions, landmark regulation or a court ruling;
  4 = major: a notable launch, a large funding round or acquisition, an important research result, a significant policy move;
  3 = solid news most readers would care about;
  2 = niche: of interest to a specialist audience;
  1 = minor: tips, small updates, opinion, listicles.
  Judge the event, not how sensational the headline sounds; most stories are 2 or 3.

"default_category" is only the source's usual topic; choose the category from the story itself.

<items>
${JSON.stringify(items)}
</items>`;
}
