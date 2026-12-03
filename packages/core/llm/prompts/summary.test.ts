import { describe, expect, it } from 'vitest';
import { summaryPrompt, toSummaryContent, type SummaryInput } from './summary';

const input = (over: Partial<SummaryInput> = {}): SummaryInput => ({
  title: 'OpenAI launches Dots, an agent that books travel',
  coverage: [
    { outlet: 'TechCrunch', title: 'OpenAI launches Dots' },
    { outlet: 'The Verge', title: 'OpenAI’s Dots books your trips' },
  ],
  articles: [
    {
      outlet: 'TechCrunch',
      title: 'OpenAI launches "Dots"',
      text: 'OpenAI on Wednesday launched Dots, an agent that books flights and hotels.',
    },
  ],
  excerpts: ['OpenAI launched Dots.'],
  ...over,
});

const words = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

describe('summaryPrompt', () => {
  it('grounds the model in the article text and lists the coverage', () => {
    const prompt = summaryPrompt('tldr', input());
    expect(prompt.startsWith('<mode>tldr</mode>\nStory: OpenAI launches Dots')).toBe(true);
    expect(prompt).toContain('- The Verge: OpenAI’s Dots books your trips');
    expect(prompt).toContain(`<article outlet="TechCrunch" title="OpenAI launches 'Dots'">`);
    expect(prompt).not.toContain('<excerpts>');
  });

  it('asks for a WhatsApp blurb that adds to the headline it goes under', () => {
    expect(summaryPrompt('whatsapp', input())).toContain(
      "It goes right under the headline, so don't repeat it",
    );
  });

  it('falls back to headlines and excerpts when no article text was read', () => {
    const prompt = summaryPrompt('simple', input({ articles: [] }));
    expect(prompt).toContain('Only the headlines and feed excerpts are available');
    expect(prompt).toContain('<excerpts>\nOpenAI launched Dots.\n</excerpts>');
  });

  it('keeps the article text within a 24,000-character budget', () => {
    const big = 'Ω'.repeat(20_000);
    const prompt = summaryPrompt(
      'why',
      input({
        articles: [
          { outlet: 'A', title: 'a', text: big },
          { outlet: 'B', title: 'b', text: big },
          { outlet: 'C', title: 'c', text: big },
        ],
      }),
    );
    expect(prompt.match(/Ω/g)).toHaveLength(24_000);
    expect(prompt).toContain('<article outlet="B"');
    expect(prompt).not.toContain('<article outlet="C"');
  });
});

describe('toSummaryContent', () => {
  it('keeps three TL;DR bullets of at most 20 words', () => {
    const content = toSummaryContent(
      'tldr',
      {
        bullets: ['- First fact.', `• ${words(25)}`, 'Third.', 'A fourth is dropped.'],
        bottom_line: 'Bottom line: It matters.',
      },
      input(),
    );
    expect(content).toEqual({
      bullets: ['First fact.', `${words(20)}…`, 'Third.'],
      bottomLine: 'It matters.',
    });
  });

  it('cuts the simple explanation after the last sentence that fits in 120 words', () => {
    const s1 = `${words(70, 'alpha')}.`;
    const s2 = `${words(40, 'beta')}.`;
    const s3 = `${words(30, 'gamma')}.`;
    expect(toSummaryContent('simple', { text: `${s1} ${s2} ${s3}` }, input())).toEqual({
      text: `${s1} ${s2}`,
    });
    // One endless sentence is cut at the word limit instead.
    expect(toSummaryContent('simple', { text: words(130) }, input())).toEqual({
      text: `${words(120)}…`,
    });
  });

  it('clips each "why it matters" point', () => {
    expect(
      toSummaryContent(
        'why',
        { industry: words(40), developers: 'Developers get an API.', watch_next: 'Pricing.' },
        input(),
      ),
    ).toEqual({
      industry: `${words(35)}…`,
      developers: 'Developers get an API.',
      watchNext: 'Pricing.',
    });
  });

  it('keeps only terms that appear in the material, once each, at most five', () => {
    const material = input({
      articles: [
        {
          outlet: 'TechCrunch',
          title: 't',
          text: 'Dots uses a Vector Database, retrieval-augmented generation, an LLM agent, tokens, embeddings and quantization.',
        },
      ],
    });
    const content = toSummaryContent(
      'terms',
      {
        terms: [
          { term: 'vector database', definition: 'Stores embeddings for search.' },
          { term: 'Vector  Database', definition: 'A duplicate.' },
          { term: 'transformer', definition: 'Not in the material.' },
          { term: 'retrieval-augmented generation', definition: words(30) },
          { term: 'LLM agent', definition: 'A model that takes actions.' },
          { term: 'tokens', definition: 'Pieces of text.' },
          { term: 'embeddings', definition: 'Vectors for text.' },
          { term: 'quantization', definition: 'Over the limit of five.' },
        ],
      },
      material,
    );
    expect(content.terms.map((t) => t.term)).toEqual([
      'vector database',
      'retrieval-augmented generation',
      'LLM agent',
      'tokens',
      'embeddings',
    ]);
    expect(content.terms[1]!.definition).toBe(`${words(25)}…`);
  });

  it('strips formatting and links from the WhatsApp blurb', () => {
    const content = toSummaryContent(
      'whatsapp',
      {
        lines: [
          '*OpenAI* launched _Dots_ https://x.example/a',
          'https://x.example/b',
          'It books trips on its own.',
          'Free in the US first.',
        ],
      },
      input(),
    );
    expect(content).toEqual({
      lines: ['OpenAI launched Dots', 'It books trips on its own.', 'Free in the US first.'],
    });
  });
});
