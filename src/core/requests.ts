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
] as const;
export type SymbolId = (typeof SYMBOLS)[number];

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
}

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
  return {
    tone: r.tone as ResultTone,
    message: r.message,
    source: r.source as RequestResult['source'],
    ...(r.caption !== undefined ? { caption: r.caption as string } : {}),
    ...(r.symbol !== undefined ? { symbol: r.symbol as SymbolId } : {}),
    ...(r.flourish !== undefined ? { flourish: r.flourish as Flourish } : {}),
  };
}

export const REQUEST_ID = /^[a-z0-9-]{1,64}$/;
