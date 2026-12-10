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

/** Short sign text: uppercase letters, spaces and ? ! . — at most 12 characters. */
export const SIGN_TEXT = /^[A-Z?!. ]{1,12}$/;

export type ResultTone = 'answer' | 'greeting' | 'acknowledge' | 'uncertain' | 'error' | 'action';

/**
 * The outcome of an owner request, produced by a responder (scripted now; model
 * or knowledge service later). Validated before it reaches the runtime: a
 * responder can only choose from vocabulary, never send animation instructions.
 */
export interface RequestResult {
  tone: ResultTone;
  caption?: string;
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
  if (r.symbol !== undefined && !SYMBOLS.includes(r.symbol as SymbolId)) throw new ValidationError('unknown symbol');
  if (r.flourish !== undefined && !FLOURISHES.includes(r.flourish as Flourish)) throw new ValidationError('unknown flourish');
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
    ...(r.symbol !== undefined ? { symbol: r.symbol as SymbolId } : {}),
    ...(r.flourish !== undefined ? { flourish: r.flourish as Flourish } : {}),
    ...(r.citations !== undefined ? { citations: [...(r.citations as string[])] } : {}),
  };
}

export const REQUEST_ID = /^[a-z0-9-]{1,64}$/;
