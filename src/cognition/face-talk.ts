import type { FaceSymbol, RequestResult } from '../core';

/**
 * Faces by request: a typed emoji Mote mirrors, or "make a sad face". Pure.
 * Mote performs an expression; it never claims to feel it. Messages describe
 * the performance in parentheses, so the readable text says what happened.
 */
type R = Omit<RequestResult, 'source'>;

/** Typed emoji → the face Mote mirrors. Checked on the raw prompt (normalizing strips emoji). */
const EMOJI: ReadonlyArray<[RegExp, FaceSymbol]> = [
  [/[😢😭😞😔☹🙁😿🥺]/u, 'sad'],
  [/[😠😡🤬😤👿]/u, 'angry'],
  [/[😳😊☺🫣🙈]/u, 'embarrassed'],
  [/[🤪😜😝😛🤡]/u, 'goofy'],
  [/[😬🫠]/u, 'cringe'],
  [/[🙂😀😃😄😁😆😺]/u, 'smile'],
];

const WORDS: ReadonlyArray<[string, FaceSymbol]> = [
  ['sad|unhappy|frowny|crying', 'sad'],
  ['angry|mad|grumpy|furious|annoyed', 'angry'],
  ['embarrassed|shy|blushing|bashful|flustered', 'embarrassed'],
  ['goofy|silly|derpy', 'goofy'],
  ['cringe|cringy|cringey|wincing|grimacing|awkward', 'cringe'],
  ['happy|smiley|smiling', 'smile'],
];

const SAY: Record<FaceSymbol, string> = {
  smile: '(smiles)',
  sad: '(makes a sad face)',
  angry: '(huffs and puffs, grumpily)',
  embarrassed: '(blushes and looks away)',
  goofy: '(pulls a goofy face)',
  cringe: '(winces)',
};

const face = (f: FaceSymbol, message = SAY[f]): R => ({ tone: 'acknowledge', symbol: f, message });

/**
 * @param raw the prompt as typed (for emoji)
 * @param p   the normalized prompt (lowercase words)
 */
export function faceReply(raw: string, p: string): R | null {
  // "make a sad face", "show me your angry face", "pull a goofy face"; or "be shy", "look grumpy", "act silly".
  for (const [words, f] of WORDS) {
    const madeFace = new RegExp(`\\b(make|do|show|give|pull|try|see)\\b.*\\b(${words})\\b.*\\bface\\b`).test(p);
    const acting = new RegExp(`(^|\\b(can you|could you|please|now) )(be|look|act|get) (so |really |very |all )?(${words})\\b`).test(p);
    if (madeFace || acting) return face(f);
  }
  // "that's so cringe", "cringe!", "you're cringe": a wince (never aimed at anyone).
  if (/^(so |that'?s (so )?|this is (so )?|you'?re (so )?|ugh )?(cringe|cringy|cringey)( af)?$/.test(p)) return face('cringe', '(winces along)');
  // An emoji on its own (or nearly): mirror it.
  if (p.split(' ').filter(Boolean).length <= 3) {
    for (const [re, f] of EMOJI) if (re.test(raw)) return face(f, f === 'sad' ? '(makes a sympathetic sad face)' : SAY[f]);
  }
  return null;
}
