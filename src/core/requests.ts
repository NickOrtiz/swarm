import { ValidationError } from './validate-error';

/**
 * Semantic symbols a character may express. Embodiments choose how: Mote draws
 * them in particles, a text embodiment names them, a speaking character might
 * say them. Mirrors the shape vocabulary in docs/BEHAVIORS.md.
 */
export const SYMBOLS = [
  'question',
  'exclamation',
  'check',
  'cross',
  'arrow',
  'ellipsis',
  'lightbulb',
  'hourglass',
  'warning',
  'stop',
  'smile',
  'heart',
  'star',
  'snowflake',
  'sun',
  'cloud',
  'raindrop',
  'note',
  // Faces: expressions, not claims of feeling. Embodiments perform them their own way.
  'sad',
  'angry',
  'embarrassed',
  'goofy',
  'cringe',
] as const;
export type SymbolId = (typeof SYMBOLS)[number];

/** Symbols that are faces (a body with a face forms them on itself rather than drawing a figure). */
export const FACE_SYMBOLS = ['smile', 'sad', 'angry', 'embarrassed', 'goofy', 'cringe'] as const satisfies readonly SymbolId[];
export type FaceSymbol = (typeof FACE_SYMBOLS)[number];
export function isFaceSymbol(id: string | undefined): id is FaceSymbol {
  return (FACE_SYMBOLS as readonly string[]).includes(id ?? '');
}

/** Short sign text: uppercase letters, digits, spaces and ? ! . : ° % - / — at most 12 characters. */
export const SIGN_TEXT = /^[A-Z0-9?!.:°%/ -]{1,12}$/;

export type ResultTone = 'answer' | 'greeting' | 'acknowledge' | 'uncertain' | 'error' | 'action';

/**
 * The outcome of an owner request, produced by a responder (scripted now; model
 * or knowledge service later). Validated before it reaches the runtime: a
 * responder can only choose from vocabulary, never send animation instructions.
 */
export interface RequestResult {
  tone: ResultTone;
  caption?: string;
  /** A second sign, shown after the caption. */
  detail?: string;
  symbol?: SymbolId;
  /** Readable text for the secondary panel. */
  message: string;
  /** Where the content came from. Scripted results must never be presented as knowledge. */
  source: 'scripted' | 'model' | 'knowledge';
  /** Optional ritual performance around the reveal (validated vocabulary). */
  flourish?: Flourish;
  /**
   * Document ids the answer is grounded in. The runtime keeps only ids that a
   * real retrieval returned — a responder cannot invent a citation.
   */
  citations?: string[];
  /** The answer to a yes-or-no question, so a character can show it without words. */
  verdict?: Verdict;
}

/** Yes, no, or not sure: the gist of an answer to a yes-or-no question. */
export const VERDICTS = ['yes', 'no', 'unsure'] as const;
export type Verdict = (typeof VERDICTS)[number];

const YES_NO_QUESTION =
  /^(?:(?:hey|ok(?:ay)?|so|and|but|well)[,!]?\s+)?(?:please[,]?\s+)?(?:is|are|am|was|were|do|does|did|can|could|will|would|should|shall|has|have|had|may|might|must|isn'?t|aren'?t|wasn'?t|don'?t|doesn'?t|didn'?t|can'?t|won'?t|shouldn'?t|haven'?t|hasn'?t)\b/i;
const UNSURE = /^(?:i'?m not (?:sure|certain)|not (?:sure|certain)|unclear|i (?:don'?t|do not) know|maybe\b|possibly\b|perhaps\b|it depends|hard to say|i can'?t (?:tell|say))/i;
const YES = /^(?:yes|yep|yeah|yup|correct|that'?s right|definitely|absolutely|sure)\b/i;
const NO = /^(?:no|nope|nah|not really|negative)\b/i;

/**
 * The verdict of an answer, when the question was a yes-or-no one and the answer says so up
 * front ("Yes, …", "No, …", "Not sure …"). Plain wording only; anything else gets none, so a
 * character never nods at something that wasn't a yes. Pure, deterministic.
 */
export function verdictOf(question: string, answer: string, tone: ResultTone = 'answer'): Verdict | undefined {
  if (!YES_NO_QUESTION.test(question.trim())) return undefined;
  const a = answer.trim().replace(/^[“"'(]+/, '');
  if (UNSURE.test(a)) return 'unsure';
  if (tone === 'uncertain') return 'unsure';
  if (tone !== 'answer' && tone !== 'acknowledge') return undefined;
  if (YES.test(a)) return 'yes';
  if (NO.test(a)) return 'no';
  return undefined;
}

/**
 * A short fact from an answer, to show at a glance (readable across a room): a time ("3:42"), a
 * temperature ("22°C"), a chance ("40%"), a count ("3"), or YES / NO for a plain yes or no. Only
 * when the question asked for it and the answer states it; never made up. Sign text, so it
 * passes SIGN_TEXT. Pure, deterministic.
 */
export function glanceOf(question: string, answer: string, verdict?: Verdict): string | undefined {
  const q = question.toLowerCase();
  const a = answer.slice(0, 300);
  if (/\btime\b/.test(q) && !/\btimer\b/.test(q)) {
    const m = /\b(\d{1,2}):(\d{2})\b/.exec(a);
    if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) return `${Number(m[1])}:${m[2]}`;
  }
  if (/\b(temperature|temp|degrees|hot|cold|warm|chilly|outside)\b/.test(q)) {
    const m = /(-?\d{1,3})\s*(?:°|º|degrees?\b)\s*([CF])?/i.exec(a);
    if (m) return `${m[1]}°${m[2]?.toUpperCase() ?? ''}`;
  }
  if (/\b(chance|percent|likely|likelihood|probability|odds|battery|rain)\b/.test(q)) {
    const m = /(\d{1,3})\s*%/.exec(a);
    if (m && Number(m[1]) <= 100) return `${m[1]}%`;
  }
  if (/\bhow many\b/.test(q)) {
    if (/^\W*(?:none|zero|no\b)/i.test(a)) return '0';
    const m = /^\D{0,24}?\b(\d{1,4})\b/.exec(a);
    if (m) return m[1];
  }
  if (verdict === 'yes') return 'YES';
  if (verdict === 'no') return 'NO';
  return undefined;
}

/** Stable logical document id (vault notes): lowercase slug. */
export const DOC_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const MAX_CITATIONS = 5;
export const MAX_RETRIEVED = 20;
/** Whether retrieved evidence answers the question. `none`: nothing matched. */
export const SUFFICIENCY = ['sufficient', 'partial', 'insufficient', 'none'] as const;
export type Sufficiency = (typeof SUFFICIENCY)[number];
/** Freshness of the best evidence. */
export const FRESHNESS = ['fresh', 'stale', 'unknown'] as const;
export type Freshness = (typeof FRESHNESS)[number];

/** Ritual reveals: a drumroll (word of the day), an oracle orb (advice), a joke's rimshot. */
export const FLOURISHES = ['drumroll', 'oracle', 'joke'] as const;
export type Flourish = (typeof FLOURISHES)[number];

const TONES: readonly ResultTone[] = ['answer', 'greeting', 'acknowledge', 'uncertain', 'error', 'action'];
const SOURCES = ['scripted', 'model', 'knowledge'] as const;

export function parseRequestResult(raw: unknown): RequestResult {
  if (typeof raw !== 'object' || raw === null) throw new ValidationError('result must be an object');
  const r = raw as Record<string, unknown>;
  if (!TONES.includes(r.tone as ResultTone)) throw new ValidationError('invalid result tone');
  if (typeof r.message !== 'string' || r.message.length > 2000) throw new ValidationError('result message must be ≤ 2000 chars');
  if (!SOURCES.includes(r.source as RequestResult['source'])) throw new ValidationError('invalid result source');
  if (r.caption !== undefined && (typeof r.caption !== 'string' || !SIGN_TEXT.test(r.caption))) {
    throw new ValidationError('caption must be 1–12 of A–Z ? ! . and spaces');
  }
  if (r.detail !== undefined && (r.caption === undefined || typeof r.detail !== 'string' || !SIGN_TEXT.test(r.detail))) {
    throw new ValidationError('detail must be sign text, after a caption');
  }
  if (r.symbol !== undefined && !SYMBOLS.includes(r.symbol as SymbolId)) throw new ValidationError('unknown symbol');
  if (r.flourish !== undefined && !FLOURISHES.includes(r.flourish as Flourish)) throw new ValidationError('unknown flourish');
  if (r.verdict !== undefined && !VERDICTS.includes(r.verdict as Verdict)) throw new ValidationError('unknown verdict');
  if (r.citations !== undefined) {
    if (!Array.isArray(r.citations) || r.citations.length > MAX_CITATIONS || !r.citations.every((c) => typeof c === 'string' && DOC_ID.test(c))) {
      throw new ValidationError(`citations must be ≤ ${MAX_CITATIONS} note ids`);
    }
  }
  return {
    tone: r.tone as ResultTone,
    message: r.message,
    source: r.source as RequestResult['source'],
    ...(r.caption !== undefined ? { caption: r.caption as string } : {}),
    ...(r.detail !== undefined ? { detail: r.detail as string } : {}),
    ...(r.symbol !== undefined ? { symbol: r.symbol as SymbolId } : {}),
    ...(r.flourish !== undefined ? { flourish: r.flourish as Flourish } : {}),
    ...(r.citations !== undefined ? { citations: [...(r.citations as string[])] } : {}),
    ...(r.verdict !== undefined ? { verdict: r.verdict as Verdict } : {}),
  };
}

export const REQUEST_ID = /^[a-z0-9-]{1,64}$/;
