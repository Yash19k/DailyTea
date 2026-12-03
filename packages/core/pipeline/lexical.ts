import { stemmer } from 'stemmer';

/**
 * Lexical similarity for clustering (SPEC §5.4): title tokens without stopwords, Jaccard,
 * and heuristic named entities from a curated alias map. Also canonicalizes entity names
 * returned by the classifier ("GPT 5", "gpt-5" → "GPT-5").
 */

// ── tokens ────────────────────────────────────────────────────────────────────

const STOPWORDS = new Set(
  `a about above after again against all am an and any are as at be because been before being
  below between both but by can could did do does doing down during each few for from further
  had has have having he her here hers herself him himself his how i if in into is it its itself
  just me more most my myself no nor not now of off on once only or other our ours ourselves out
  over own same she should so some such than that the their theirs them themselves then there
  these they this those through to too under until up very was we were what when where which
  while who whom why will with would you your yours yourself yourselves
  says say said report reports reported new news via amid after vs versus heres here's today
  week year years day days latest update updates get gets got make makes made big top first
  one two three may might must also still yet ever every much many lot lots like way ways
  now's it's that's what's who's let's could've would've should
  january february march april june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec
  ask show tell hn
  announce introduce available availability preview
  exclusive explained explainer opinion breaking
  bloomberg reuters pti ians afp
  usd inr rs eur gbp dollar`
    .split(/\s+/)
    .filter(Boolean),
);
/**
 * Template words that recur across unrelated headlines are stopwords too: months, years
 * and quarters ("Ask HN: … (December 2026)"), press-release boilerplate ("Announcing …
 * (Preview)"), wire-service credits and currency codes. Inflections are caught by
 * comparing stems. News verbs (launch, unveil, roll out) stay: outlets covering the same
 * story often share them, and alone they can't satisfy the shared-token minimum.
 */
const STOP_STEMS = new Set([...STOPWORDS].map((w) => stemmer(w)));
const LOW_SIGNAL = /^(?:(?:19|20)\d{2}|q[1-4]|h[12]|fy\d{2}(?:\d{2})?)$/;

/** Model families written as "GPT 5" / "gpt5" / "GPT-5" become one token: "gpt-5". */
const MODEL_FAMILY =
  /\b(gpt|llama|qwen|gemma|grok|claude|gemini|nova|phi|mixtral|deepseek)[\s-]?(\d+(?:\.\d+)?)/g;

/** "$1.5B", "1.5 bn", "USD 1.5 billion" → "1.5 billion"; "Rs 500 cr" → "500 crore". */
const AMOUNT_UNITS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(\d)\s?(?:bn|b)\b/g, '$1 billion'],
  [/(\d)\s?(?:mn|m)\b/g, '$1 million'],
  [/(\d)\s?tn\b/g, '$1 trillion'],
  [/(\d)\s?cr\b/g, '$1 crore'],
];

/** Lowercased headline words; model names joined, amounts normalized, punctuation dropped. */
function headlineWords(title: string): string[] {
  let s = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`]/g, "'")
    .replace(/(\d),(?=\d)/g, '$1') // 1,500 / 1,50,000
    .replace(MODEL_FAMILY, '$1-$2')
    .replace(/\bus\$/g, ' ');
  for (const [re, to] of AMOUNT_UNITS) s = s.replace(re, to);
  return (
    s
      .replace(/'s\b/g, '')
      // keep hyphens/dots inside words and numbers (gpt-5, 3.5, node.js); drop other punctuation
      .replace(/[^a-z0-9.\-+]+/g, ' ')
      .replace(/(^|\s)[.\-+]+|[.\-+]+(?=\s|$)/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  );
}

/** Porter stem for plain words ("commits", "committed", "commitment" → "commit"). */
const stem = (word: string) => (/^[a-z]{4,}$/.test(word) ? stemmer(word) : word);

function contentWords(title: string): Array<{ word: string; token: string }> {
  const out: Array<{ word: string; token: string }> = [];
  for (const word of headlineWords(title)) {
    if (STOPWORDS.has(word) || LOW_SIGNAL.test(word)) continue;
    if (word.length < 2 && !/\d/.test(word)) continue;
    const token = stem(word);
    if (!STOP_STEMS.has(token)) out.push({ word, token });
  }
  return out;
}

/** Content words of a headline, unstemmed (for full-text queries, which stem themselves). */
export function titleWords(title: string): string[] {
  return contentWords(title).map((w) => w.word);
}

/** Stemmed content tokens of a headline, for Jaccard. */
export function titleTokens(title: string): Set<string> {
  return new Set(contentWords(title).map((w) => w.token));
}

export function intersectionSize<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

export function jaccard<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const inter = intersectionSize(a, b);
  return inter / (a.size + b.size - inter);
}

/**
 * True when a line only rephrases the headline: ≥ 70 % of its content words are already in
 * it. Share hooks and blurb lines go right under the headline, so those add nothing.
 */
export function restatesHeadline(line: string, headline: string): boolean {
  const own = titleTokens(line);
  if (own.size === 0) return false;
  return intersectionSize(own, titleTokens(headline)) / own.size >= 0.7;
}

// ── entities ──────────────────────────────────────────────────────────────────

/** canonical name → aliases (the canonical name itself always matches). */
const ENTITY_ALIASES: Record<string, string[]> = {
  // AI labs & companies
  OpenAI: ['Open AI', 'Openai'],
  Anthropic: [],
  'Google DeepMind': ['DeepMind'],
  Google: ['Alphabet'],
  Meta: ['Meta Platforms', 'Facebook'],
  Microsoft: ['MSFT'],
  Apple: [],
  Amazon: [],
  AWS: ['Amazon Web Services'],
  Nvidia: ['NVIDIA'],
  AMD: [],
  Intel: [],
  TSMC: [],
  Qualcomm: [],
  Samsung: [],
  Broadcom: [],
  'Arm Holdings': [],
  xAI: ['XAI'],
  'Mistral AI': ['Mistral'],
  'Hugging Face': ['HuggingFace'],
  GitHub: ['Github'],
  Perplexity: [],
  Cohere: [],
  'Stability AI': [],
  Tesla: [],
  SpaceX: [],
  ByteDance: [],
  TikTok: [],
  WhatsApp: [],
  Instagram: [],
  YouTube: [],
  LinkedIn: [],
  Netflix: [],
  Spotify: [],
  Uber: [],
  Twitter: [],
  Micron: [],
  'SK Hynix': [],
  ASML: [],
  Foxconn: [],
  CrowdStrike: [],
  Alibaba: [],
  Tencent: [],
  Baidu: [],
  DeepSeek: [],
  Huawei: [],
  Oracle: [],
  IBM: [],
  Salesforce: [],
  Cloudflare: [],
  Databricks: [],
  Snowflake: [],
  CoreWeave: [],
  Cursor: ['Anysphere'],
  // India
  Reliance: ['Reliance Industries', 'RIL'],
  Jio: ['Reliance Jio', 'Jio Platforms'],
  Infosys: [],
  TCS: ['Tata Consultancy Services'],
  Wipro: [],
  HCLTech: ['HCL Tech', 'HCL Technologies'],
  Flipkart: [],
  Eternal: ['Zomato'],
  Swiggy: [],
  Paytm: [],
  'Ola Electric': [],
  Krutrim: [],
  'Sarvam AI': ['Sarvam'],
  Zepto: [],
  Razorpay: [],
  PhonePe: [],
  Meesho: [],
  Nykaa: [],
  Zerodha: [],
  Groww: [],
  UPI: [],
  ISRO: [],
  MeitY: [],
  RBI: ['Reserve Bank of India'],
  SEBI: [],
  'IndiaAI Mission': ['IndiaAI'],
  // regulators / governments
  'European Union': ['EU'],
  FTC: ['Federal Trade Commission'],
  DOJ: ['Justice Department', 'Department of Justice'],
  SEC: ['Securities and Exchange Commission'],
  CCI: ['Competition Commission of India'],
  // products & models
  ChatGPT: ['Chatgpt'],
  'GPT-5': [],
  'GPT-4o': [],
  Claude: [],
  Gemini: [],
  Llama: [],
  Grok: [],
  Copilot: ['GitHub Copilot', 'Microsoft Copilot'],
  Sora: [],
  Veo: [],
  Qwen: [],
  'Amazon Bedrock': ['Bedrock'],
  'Amazon Nova': [],
  SageMaker: ['Amazon SageMaker'],
  Siri: [],
  Alexa: [],
  Android: [],
  iPhone: [],
  Pixel: [],
  Windows: [],
  Azure: ['Microsoft Azure'],
  'Google Cloud': [],
  'Vision Pro': [],
  CUDA: [],
  Blackwell: [],
  Rubin: [],
  Kubernetes: [],
  Linux: [],
  Rust: [],
  Python: [],
  TypeScript: [],
  'Model Context Protocol': ['MCP'],
  // people
  'Sam Altman': ['Altman'],
  'Elon Musk': ['Musk'],
  'Sundar Pichai': ['Pichai'],
  'Satya Nadella': ['Nadella'],
  'Jensen Huang': [],
  'Mark Zuckerberg': ['Zuckerberg'],
  'Dario Amodei': ['Amodei'],
  'Demis Hassabis': ['Hassabis'],
  'Tim Cook': [],
  'Andy Jassy': ['Jassy'],
  'Mukesh Ambani': [],
  'Ashwini Vaishnaw': ['Vaishnaw'],
  'Azim Premji': ['Premji'],
  'Nandan Nilekani': ['Nilekani'],
  'Narayana Murthy': [],
  'Gautam Adani': [],
  'Deepinder Goyal': [],
  'Bhavish Aggarwal': [],
  'Vijay Shekhar Sharma': [],
  'Jeff Bezos': ['Bezos'],
  'Lisa Su': [],
  'Mustafa Suleyman': ['Suleyman'],
  'Donald Trump': ['Trump'],
  'Narendra Modi': ['PM Modi', 'Modi'],
};

/**
 * Who a person, product or unit belongs to. Used only to decide whether two headlines
 * name *different* subjects: "Jensen Huang admits…" and "Nvidia admits…" don't conflict.
 */
const AFFILIATION: Record<string, string[]> = {
  'Google DeepMind': ['Google'],
  AWS: ['Amazon'],
  'Amazon Bedrock': ['AWS', 'Amazon'],
  'Amazon Nova': ['AWS', 'Amazon'],
  SageMaker: ['AWS', 'Amazon'],
  Alexa: ['Amazon'],
  Jio: ['Reliance'],
  TikTok: ['ByteDance'],
  WhatsApp: ['Meta'],
  Instagram: ['Meta'],
  YouTube: ['Google'],
  Android: ['Google'],
  Pixel: ['Google'],
  'Google Cloud': ['Google'],
  Gemini: ['Google'],
  Veo: ['Google'],
  LinkedIn: ['Microsoft'],
  GitHub: ['Microsoft'],
  Copilot: ['Microsoft', 'GitHub'],
  Windows: ['Microsoft'],
  Azure: ['Microsoft'],
  ChatGPT: ['OpenAI'],
  Sora: ['OpenAI'],
  Claude: ['Anthropic'],
  Llama: ['Meta'],
  Grok: ['xAI'],
  Qwen: ['Alibaba'],
  Siri: ['Apple'],
  iPhone: ['Apple'],
  'Vision Pro': ['Apple'],
  CUDA: ['Nvidia'],
  Blackwell: ['Nvidia'],
  Rubin: ['Nvidia'],
  Twitter: ['xAI'],
  Krutrim: ['Ola Electric'],
  'Sam Altman': ['OpenAI'],
  'Elon Musk': ['Tesla', 'xAI', 'SpaceX', 'Twitter'],
  'Sundar Pichai': ['Google'],
  'Satya Nadella': ['Microsoft'],
  'Jensen Huang': ['Nvidia'],
  'Mark Zuckerberg': ['Meta'],
  'Dario Amodei': ['Anthropic'],
  'Demis Hassabis': ['Google DeepMind', 'Google'],
  'Tim Cook': ['Apple'],
  'Andy Jassy': ['Amazon'],
  'Jeff Bezos': ['Amazon'],
  'Mukesh Ambani': ['Reliance', 'Jio'],
  'Azim Premji': ['Wipro'],
  'Nandan Nilekani': ['Infosys'],
  'Narayana Murthy': ['Infosys'],
  'Deepinder Goyal': ['Eternal'],
  'Bhavish Aggarwal': ['Ola Electric', 'Krutrim'],
  'Vijay Shekhar Sharma': ['Paytm'],
  'Lisa Su': ['AMD'],
  'Mustafa Suleyman': ['Microsoft'],
};
/** Versioned model names ("GPT-5.1", "Gemini 3.5 Flash") by family. */
const FAMILY_ORG: Record<string, string> = {
  gpt: 'OpenAI',
  gemini: 'Google',
  gemma: 'Google',
  claude: 'Anthropic',
  llama: 'Meta',
  grok: 'xAI',
  qwen: 'Alibaba',
  deepseek: 'DeepSeek',
  nova: 'Amazon',
  phi: 'Microsoft',
  mixtral: 'Mistral AI',
};

/** Entity keys plus the keys of the organizations they belong to. */
export function affiliatedKeys(entities: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const e of entities) {
    keys.add(entityKey(e));
    for (const org of AFFILIATION[e] ?? []) keys.add(entityKey(org));
    const family = FAMILY_ORG[e.split(/[\s-]/)[0]!.toLowerCase()];
    if (family) keys.add(entityKey(family));
  }
  return keys;
}

/** Lookup key: lowercase, accents/punctuation stripped, letter↔digit boundaries spaced. */
export function entityKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CANONICAL_BY_KEY = new Map<string, string>();
const MATCHERS: Array<{ canonical: string; re: RegExp }> = [];
for (const [canonical, aliases] of Object.entries(ENTITY_ALIASES)) {
  for (const name of [canonical, ...aliases]) {
    CANONICAL_BY_KEY.set(entityKey(name), canonical);
    // Proper nouns match with their own casing ("Cursor", not "cursor"; "SEC", not "sec");
    // names with digits ("GPT-5") also match "gpt 5" / "GPT5". Never inside "GPT-5.1".
    const hasDigit = /\d/.test(name);
    const parts = hasDigit ? entityKey(name).split(' ') : name.split(/[\s-]+/);
    const body = parts.map(escapeRe).join('[\\s\\-]?');
    const re = new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9]|\\.\\d)`, hasDigit ? 'i' : '');
    MATCHERS.push({ canonical, re });
  }
}

const MODEL_NAME =
  /\b(GPT|Llama|Qwen|Gemma|Grok|Claude|Gemini|Nova|Phi|Mixtral|DeepSeek)[\s-]?(\d{1,2}(?:\.\d{1,2})?(?:[\s-]?(?:mini|nano|pro|flash|lite|ultra|turbo|max|opus|sonnet|haiku|instruct|o)){0,2})\b/gi;

/** Canonical display name for an entity (alias map first, then light normalization). */
export function canonicalEntity(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim();
  if (!trimmed) return trimmed;
  const known = CANONICAL_BY_KEY.get(entityKey(trimmed));
  if (known) return known;
  const model = new RegExp(MODEL_NAME.source, 'i').exec(trimmed);
  if (model && model[0].length === trimmed.length) return formatModelName(model[1]!, model[2]!);
  return trimmed;
}

const FAMILY_CASE: Record<string, string> = {
  gpt: 'GPT',
  llama: 'Llama',
  qwen: 'Qwen',
  gemma: 'Gemma',
  grok: 'Grok',
  claude: 'Claude',
  gemini: 'Gemini',
  nova: 'Nova',
  phi: 'Phi',
  mixtral: 'Mixtral',
  deepseek: 'DeepSeek',
};

function formatModelName(family: string, version: string): string {
  const fam = FAMILY_CASE[family.toLowerCase()] ?? family;
  const v = version.trim().replace(/\s+/g, '-');
  const parts = v.split('-');
  const head = parts[0]!;
  const rest = parts.slice(1).map((p) => p.toLowerCase());
  // GPT uses hyphens (GPT-5, GPT-4o); the others use spaces (Llama 4, Gemini 3.5 Flash).
  if (fam === 'GPT')
    return [`GPT-${head}${rest.includes('o') ? 'o' : ''}`, ...rest.filter((r) => r !== 'o')].join(
      '-',
    );
  return [fam, head, ...rest.map((r) => r[0]!.toUpperCase() + r.slice(1))].join(' ');
}

/** Heuristic entities in a headline/excerpt: curated names + versioned model names. */
export function extractEntities(text: string): string[] {
  const found = new Set<string>();
  for (const { canonical, re } of MATCHERS) if (re.test(text)) found.add(canonical);
  const models = new Set<string>();
  for (const m of text.matchAll(MODEL_NAME)) models.add(formatModelName(m[1]!, m[2]!));
  for (const model of models) {
    found.add(model);
    // A versioned model supersedes its prefixes: "Gemini 3.5 Flash" drops "Gemini",
    // "GPT-4o mini" drops "GPT-4o" (unless "GPT-4o" is itself mentioned separately).
    const key = entityKey(model);
    for (const e of found) {
      if (!models.has(e) && key.startsWith(`${entityKey(e)} `)) found.delete(e);
    }
  }
  // Keep the most specific of overlapping names.
  if (found.has('Google DeepMind')) found.delete('Google');
  if (found.has('Amazon Bedrock') || found.has('Amazon Nova') || found.has('AWS')) {
    found.delete('Amazon');
  }
  if (found.has('Jio')) found.delete('Reliance');
  return [...found];
}

/** Dedupe (case-insensitive, by canonical form), keep order, cap the list. */
export function normalizeEntities(names: readonly string[], max = 8): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    const c = canonicalEntity(n);
    const key = entityKey(c);
    if (!c || seen.has(key)) continue;
    seen.add(key);
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

export function sharedEntityCount(a: readonly string[], b: readonly string[]): number {
  const keys = new Set(a.map((e) => entityKey(e)));
  let n = 0;
  for (const e of new Set(b.map((x) => entityKey(x)))) if (keys.has(e)) n++;
  return n;
}
