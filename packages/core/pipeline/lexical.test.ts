import { describe, expect, it } from 'vitest';
import {
  affiliatedKeys,
  canonicalEntity,
  entityKey,
  extractEntities,
  jaccard,
  normalizeEntities,
  restatesHeadline,
  sharedEntityCount,
  titleTokens,
  titleWords,
} from './lexical';

const tokens = (title: string) => [...titleTokens(title)].sort();

describe('titleTokens', () => {
  it('drops stopwords, months, years, quarters and HN prefixes', () => {
    expect(tokens('Ask HN: Who is hiring? (December 2026)')).toEqual(tokens('hiring'));
    expect(titleTokens('Show HN: The latest update for July 2025').size).toBe(0);
    expect(tokens('Infosys Q3 FY26 results')).toEqual(tokens('Infosys results'));
  });

  it('drops press-release boilerplate and wire credits', () => {
    expect(tokens('Announcing database branching (Preview), now available')).toEqual(
      tokens('database branching'),
    );
    expect(tokens('Chipmaker cuts jobs - Bloomberg News reports')).toEqual(
      tokens('chipmaker cuts jobs'),
    );
  });

  it('normalizes amounts and currency codes', () => {
    const a = titleTokens('Founder commits $1.5B to AI fund');
    expect(titleTokens('Founder commits USD 1.5 billion to AI fund')).toEqual(a);
    expect(titleTokens('Founder commits 1.5 bn to AI fund')).toEqual(a);
    expect(titleTokens('Startup raises $27 mn')).toEqual(titleTokens('Startup raises $27 million'));
    expect(titleTokens('Firm buys stake for Rs 1,500 Cr')).toEqual(
      titleTokens('Firm buys stake for ₹1500 crore'),
    );
  });

  it('stems inflections so tenses and plurals match', () => {
    expect(titleTokens('Startup commits to open models')).toEqual(
      titleTokens('Startup committed to open model'),
    );
    expect(titleTokens('Regulators launching probes')).toEqual(
      titleTokens('Regulator launches probe'),
    );
    expect(tokens('Investment firm')).toEqual(tokens('invests firms'));
  });

  it('keeps model names and versions whole', () => {
    expect(tokens('OpenAI ships GPT 5.1')).toEqual(tokens('openai ships gpt-5.1'));
    expect(titleTokens('GPT5 mini')).toContain('gpt-5');
    expect(titleTokens('GPT-5.1 is here')).not.toContain('gpt-5');
    expect(titleTokens('Python 3.14 released')).toContain('3.14');
  });

  it('drops possessives and punctuation', () => {
    expect(tokens('Nvidia’s chips: what’s next?')).toEqual(tokens('Nvidia chips next'));
  });
});

describe('titleWords', () => {
  it('returns unstemmed content words for full-text queries', () => {
    expect(titleWords('Azim Premji commits $1.5B to new AI fund')).toEqual([
      'azim',
      'premji',
      'commits',
      '1.5',
      'billion',
      'ai',
      'fund',
    ]);
  });
});

describe('jaccard', () => {
  it('is |A∩B| / |A∪B| and 0 for two empty sets', () => {
    expect(jaccard(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(1 / 3);
    expect(jaccard(new Set(['a']), new Set(['a']))).toBe(1);
    expect(jaccard(new Set(), new Set())).toBe(0);
  });
});

describe('restatesHeadline', () => {
  const headline = 'Gemini 4 Live adds live translation for 70 languages';

  it('flags lines made of the headline’s own words', () => {
    expect(restatesHeadline('Gemini 4 Live now translates 70 languages live.', headline)).toBe(
      true,
    );
    // One new word in eight is still a rephrasing.
    expect(
      restatesHeadline('Gemini 4 Live adds live translation for 70 languages in India', headline),
    ).toBe(true);
  });

  it('keeps lines that add something', () => {
    expect(restatesHeadline('Works offline on Pixel phones, even in airplane mode', headline)).toBe(
      false,
    );
    expect(restatesHeadline('Gemini now speaks Tamil and Bengali, offline', headline)).toBe(false);
  });

  it('never flags a line without content words', () => {
    expect(restatesHeadline('Wow.', headline)).toBe(false);
  });
});

describe('extractEntities', () => {
  it('maps aliases to canonical names', () => {
    expect(extractEntities('Zomato parent posts profit')).toEqual(['Eternal']);
    expect(extractEntities('Open AI and Facebook sign a deal').sort()).toEqual(['Meta', 'OpenAI']);
  });

  it('matches proper nouns case-sensitively', () => {
    expect(extractEntities('Move the cursor to the bedrock of the windows arm')).toEqual([]);
    expect(extractEntities('Cursor raises money; Windows gets Bedrock support').sort()).toEqual(
      ['Amazon Bedrock', 'Cursor', 'Windows'].sort(),
    );
  });

  it('extracts versioned models, which supersede their family', () => {
    const found = extractEntities('Google unveils Gemini 3.5 Flash');
    expect(found).toContain('Gemini 3.5 Flash');
    expect(found).toContain('Google');
    expect(found).not.toContain('Gemini');
    expect(extractEntities('OpenAI ships GPT-5.1')).toEqual(['OpenAI', 'GPT-5.1']);
    expect(extractEntities('gpt 4o mini pricing')).toEqual(['GPT-4o-mini']);
  });

  it('keeps the most specific of overlapping names', () => {
    expect(extractEntities('Google DeepMind solves a math problem')).toEqual(['Google DeepMind']);
    expect(extractEntities('Amazon expands Bedrock')).toEqual(['Amazon Bedrock']);
    expect(extractEntities('Reliance Jio launches AI plan')).toEqual(['Jio']);
  });
});

describe('canonicalEntity / normalizeEntities', () => {
  it('canonicalizes spelling variants', () => {
    expect(canonicalEntity('GPT 5')).toBe('GPT-5');
    expect(canonicalEntity('gpt-5')).toBe('GPT-5');
    expect(canonicalEntity('Gpt5')).toBe('GPT-5');
    expect(canonicalEntity('open ai')).toBe('OpenAI');
    expect(canonicalEntity('llama 4')).toBe('Llama 4');
    expect(canonicalEntity('gemini 3.5 flash')).toBe('Gemini 3.5 Flash');
    expect(canonicalEntity('  Some   New Startup ')).toBe('Some New Startup');
  });

  it('dedupes by canonical form, keeps order and caps the list', () => {
    expect(normalizeEntities(['OpenAI', 'Open AI', 'openai', 'GPT 5', 'GPT-5', 'Nvidia'])).toEqual([
      'OpenAI',
      'GPT-5',
      'Nvidia',
    ]);
    expect(normalizeEntities(['A1', 'B1', 'C1'], 2)).toEqual(['A1', 'B1']);
    expect(normalizeEntities(['', '  '])).toEqual([]);
  });

  it('counts shared entities by key', () => {
    expect(sharedEntityCount(['OpenAI', 'GPT-5'], ['openai', 'gpt 5', 'Nvidia'])).toBe(2);
    expect(sharedEntityCount([], ['Nvidia'])).toBe(0);
  });
});

describe('affiliatedKeys', () => {
  it('adds the owning organization of people, products and models', () => {
    expect(affiliatedKeys(['Jensen Huang']).has(entityKey('Nvidia'))).toBe(true);
    expect(affiliatedKeys(['ChatGPT']).has(entityKey('OpenAI'))).toBe(true);
    expect(affiliatedKeys(['GPT-5.1']).has(entityKey('OpenAI'))).toBe(true);
    expect(affiliatedKeys(['Gemini 3.5 Flash']).has(entityKey('Google'))).toBe(true);
    expect([...affiliatedKeys(['Nvidia'])]).toEqual([entityKey('Nvidia')]);
  });
});
