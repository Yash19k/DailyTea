import { describe, expect, it } from 'vitest';
import {
  chooseCluster,
  lexicalSignals,
  matchRule,
  tsQueryFor,
  type ClusterCandidate,
  type LexicalSignals,
} from './cluster';

const T = { high: 0.86, low: 0.78 };

function candidate(
  id: string,
  titles: string[],
  extra: Partial<ClusterCandidate> = {},
): ClusterCandidate {
  return {
    id,
    title: titles[0]!,
    memberTitles: titles.slice(1),
    entities: [],
    similarity: null,
    ...extra,
  };
}

const lexicalArticle = (title: string) => ({ title, hasEmbedding: false });

describe('chooseCluster — lexical mode', () => {
  it('collects one story reported by three outlets', () => {
    const story = [
      'Nvidia CEO Jensen Huang admits AI chips reached China',
      'Jensen Huang admits Nvidia chips were smuggled into China',
      'Jensen Huang admits some Nvidia AI chips reached China despite curbs',
    ];
    // Article 2 sees the cluster seeded by article 1; article 3 sees both titles.
    const second = chooseCluster(lexicalArticle(story[1]!), [candidate('c1', [story[0]!])], T);
    expect(second).toMatchObject({ clusterId: 'c1', rule: 'lexical' });
    const third = chooseCluster(lexicalArticle(story[2]!), [candidate('c1', story.slice(0, 2))], T);
    expect(third).toMatchObject({ clusterId: 'c1', rule: 'lexical' });
  });

  it('keeps apart two stories that share a company name', () => {
    expect(
      chooseCluster(
        lexicalArticle('Nvidia shares slide after export probe widens'),
        [candidate('c1', ['Nvidia unveils Rubin chips at its GTC keynote'])],
        T,
      ),
    ).toBeNull();
  });

  it('keeps apart template headlines about different companies', () => {
    expect(
      chooseCluster(
        lexicalArticle('Anthropic raises $2 billion at a $60 billion valuation'),
        [candidate('c1', ['Mistral raises $2 billion at a $60 billion valuation'])],
        T,
      ),
    ).toBeNull();
  });

  it('treats people and products as their company when checking for conflicts', () => {
    const decision = chooseCluster(
      lexicalArticle('Jensen Huang admits chips reached China'),
      [candidate('c1', ['Nvidia admits chips reached China'])],
      T,
    );
    expect(decision).toMatchObject({ clusterId: 'c1', rule: 'lexical' });
  });

  it('needs two shared tokens: short headlines do not join on one word', () => {
    expect(
      chooseCluster(
        lexicalArticle('Ask HN: Who is hiring? (December 2026)'),
        [candidate('c1', ['Ask HN: Who wants to be hired? (December 2026)'])],
        T,
      ),
    ).toBeNull();
  });

  it('joins at Jaccard ≥ 0.35 only with two shared entities', () => {
    const title = 'OpenAI rolls out Dots agent to ChatGPT Plus';
    const other = 'OpenAI expands AI agents to ChatGPT Plus users globally';
    const s = lexicalSignals({ title }, { titles: [other] });
    expect(s.jaccard).toBeGreaterThanOrEqual(0.35);
    expect(s.jaccard).toBeLessThan(0.5);
    expect(s.sharedEntities).toBe(2); // OpenAI, ChatGPT
    expect(chooseCluster(lexicalArticle(title), [candidate('c1', [other])], T)?.rule).toBe(
      'lexical',
    );
  });

  it('picks the best of several matching clusters and ignores similarity without a vector', () => {
    const decision = chooseCluster(
      lexicalArticle('Founder commits $1.5 billion to new AI fund'),
      [
        candidate('weak', ['Founder commits $1.5 billion to venture firm for hardware bets'], {
          similarity: 0.99,
        }),
        candidate('strong', ['Founder commits $1.5B to AI fund']),
      ],
      T,
    );
    expect(decision).toMatchObject({ clusterId: 'strong', rule: 'lexical', similarity: null });
  });
});

describe('chooseCluster — ties', () => {
  it('sends an exact tie to the cluster more outlets cover', () => {
    const title = 'Startup ships a faster database engine';
    const decision = chooseCluster(
      lexicalArticle(title),
      [
        candidate('small', [title], { sourceCount: 1 }),
        candidate('big', [title], { sourceCount: 4 }),
        candidate('mid', [title], { sourceCount: 2 }),
      ],
      T,
    );
    expect(decision?.clusterId).toBe('big');
  });
});

describe('chooseCluster — semantic mode', () => {
  const article = { title: 'Startup ships a faster database engine', hasEmbedding: true };

  it('joins at sim ≥ HIGH regardless of wording', () => {
    const d = chooseCluster(
      article,
      [candidate('c1', ['Unrelated words here'], { similarity: 0.9 })],
      T,
    );
    expect(d).toMatchObject({ clusterId: 'c1', rule: 'semantic', similarity: 0.9 });
  });

  it('joins in the LOW–HIGH band only with lexical support', () => {
    const supported = candidate('c1', ['Startup ships faster database engine for analytics'], {
      similarity: 0.8,
    });
    const unsupported = candidate('c2', ['Cloud bills keep rising for enterprises'], {
      similarity: 0.8,
    });
    expect(chooseCluster(article, [supported], T)?.rule).toBe('semantic+lexical');
    expect(chooseCluster(article, [unsupported], T)).toBeNull();
  });

  it('never joins below LOW, even with identical words', () => {
    expect(
      chooseCluster(article, [candidate('c1', [article.title], { similarity: 0.7 })], T),
    ).toBeNull();
  });

  it('falls back to lexical rules for clusters without a centroid', () => {
    expect(
      chooseCluster(article, [candidate('c1', ['Startup ships a faster database engine today'])], T)
        ?.rule,
    ).toBe('lexical');
  });

  it('ranks semantic matches above lexical ones', () => {
    const d = chooseCluster(
      article,
      [
        candidate('lex', [article.title]),
        candidate('sem', ['Something else entirely'], { similarity: 0.88 }),
      ],
      T,
    );
    expect(d?.clusterId).toBe('sem');
  });
});

describe('matchRule', () => {
  const s = (o: Partial<LexicalSignals>): LexicalSignals => ({
    jaccard: 0,
    sharedTokens: 0,
    sharedEntities: 0,
    entityConflict: false,
    ...o,
  });

  it('applies the lexical-only thresholds and guards', () => {
    expect(matchRule(s({ jaccard: 0.5, sharedTokens: 2 }), null, T)).toBe('lexical');
    expect(matchRule(s({ jaccard: 0.5, sharedTokens: 1 }), null, T)).toBeNull();
    expect(matchRule(s({ jaccard: 0.4, sharedTokens: 3 }), null, T)).toBeNull();
    expect(matchRule(s({ jaccard: 0.4, sharedTokens: 3, sharedEntities: 2 }), null, T)).toBe(
      'lexical',
    );
    expect(
      matchRule(s({ jaccard: 0.9, sharedTokens: 5, entityConflict: true }), null, T),
    ).toBeNull();
  });

  it('lets the entity guard veto the semantic band but not a HIGH match', () => {
    const conflicting = s({ jaccard: 0.6, sharedTokens: 4, entityConflict: true });
    expect(matchRule(conflicting, 0.8, T)).toBeNull();
    expect(matchRule(conflicting, 0.9, T)).toBe('semantic');
    expect(matchRule(s({ sharedEntities: 2, sharedTokens: 1 }), 0.8, T)).toBe('semantic+lexical');
  });

  it('needs a shared headline word before entities can assist', () => {
    // Live case: two IBM posts on the Hugging Face blog in the LOW–HIGH band, no common word.
    expect(matchRule(s({ sharedEntities: 2, sharedTokens: 0 }), 0.82, T)).toBeNull();
  });
});

describe('tsQueryFor', () => {
  it('ORs unstemmed content words, splitting compounds and dropping numbers', () => {
    expect(tsQueryFor('Azim Premji commits $1.5B to new AI fund')).toBe(
      'azim | premji | commits | billion | ai | fund',
    );
    expect(tsQueryFor('Node.js 24 & C++: what’s new?')).toBe('node | js | 24');
  });

  it('returns null when nothing is left and caps long headlines', () => {
    expect(tsQueryFor('What is new? (December 2026)')).toBeNull();
    const long = Array.from(
      { length: 30 },
      (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`,
    );
    expect(tsQueryFor(long.join(' '))!.split(' | ')).toHaveLength(12);
  });
});
