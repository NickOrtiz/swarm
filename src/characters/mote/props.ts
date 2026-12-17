import type { Verdict } from '../../core';
import { moteDisplays } from './displays';

/**
 * Props: after an answer, Mote may briefly become an object from its display library that shows
 * what the answer says (an umbrella when rain is coming, a mug for a coffee break). Show, don't
 * tell. Only approved objects, and only when the answer itself supports it: never an umbrella
 * for "No, 5% chance".
 */
export interface PropRule {
  /** The 3D object (display library id without "object-"). */
  object: string;
  /** The answer (or, for `asked`, the question) must say this. */
  when: RegExp;
  /** …and must not say this. */
  unless?: RegExp;
  /** Match the question as well as the answer (a request rather than a fact). */
  asked?: boolean;
}

const LOW_CHANCE = /\b(?:[0-9]|[1-3][0-9]|4[0-9])\s*%/;

export const PROP_RULES: readonly PropRule[] = [
  {
    object: 'umbrella',
    when: /\b(rain|raining|rainy|showers?|drizzle|storms?|thunder(?:storms?)?)\b/i,
    unless: new RegExp(`^\\W*(?:no|nope|not)\\b|\\b(?:won'?t|will not|not|unlikely|dry|no rain)\\b|${LOW_CHANCE.source}|pretend`, 'i'),
  },
  { object: 'mug', when: /\b(coffee|espresso|latte|cappuccino|tea break|coffee break)\b/i, unless: /^\W*(?:no|nope)\b/i, asked: true },
];

/** How long a prop stays (it turns slowly for a moment, then Mote is itself again). */
export const PROP_MS = 3500;

/**
 * The prop for an answer, or null. Only approved objects (docs/DISPLAYS.md): a proposed one
 * waits for the director, whatever the answer says. Pure apart from the approved list.
 */
export function propFor(question: string, answer: string, verdict: Verdict | undefined, approved: ReadonlySet<string> = approvedObjects()): string | null {
  if (verdict === 'no' || verdict === 'unsure') return null;
  for (const r of PROP_RULES) {
    if (!approved.has(r.object)) continue;
    const said = r.when.test(answer) || (r.asked === true && r.when.test(question));
    if (said && !r.unless?.test(answer)) return r.object;
  }
  return null;
}

/** Objects the director has approved, from the display library. */
export function approvedObjects(): Set<string> {
  return new Set(
    moteDisplays()
      .filter((d) => d.kind === 'object' && d.status === 'approved')
      .map((d) => d.id.replace(/^object-/, '')),
  );
}
