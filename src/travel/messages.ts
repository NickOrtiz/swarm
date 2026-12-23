/**
 * What devices say to each other so that one character shows on one of them at a time (docs/TRAVEL.md).
 * Who sent a message is known from the connection, never from the message. Everything received is
 * checked field by field here and rebuilt; anything else in it is dropped.
 */

/** Why a device can't receive the character right now. */
export const BLOCKS = ['locked', 'asleep', 'quiet', 'focus', 'stopped', 'dismissed'] as const;
export type Block = (typeof BLOCKS)[number];

/** Text the owner sends along. It can only be shown: nothing opens, runs or saves it. */
export interface Note {
  id: string;
  text: string;
}

export type TravelMessage =
  /** Said every so often, and at once when something changes. `at`: when the character was last used here.
   *  `welcome`: travelling on its own is on there, and the owner used that device recently.
   *  `news`: it takes news from other programs on the other devices (news.ts).
   *  `reminders`: it shows reminders set on the other devices (reminders.ts).
   *  `memory`: it shares what the character remembers (memory.ts). */
  | { v: 1; t: 'hello'; here: boolean; at: number; blocked: Block | null; arrived: string | null; welcome: boolean; news: boolean; reminders: boolean; memory: boolean }
  /** May it come over? */
  | { v: 1; t: 'offer'; trip: string }
  | { v: 1; t: 'yes'; trip: string }
  | { v: 1; t: 'no'; trip: string; why: Block | null }
  /** The owner summoned it here: send it over. */
  | { v: 1; t: 'call'; trip: string; at: number }
  | { v: 1; t: 'coming'; trip: string }
  /** It has left the other screen. */
  | { v: 1; t: 'depart'; trip: string; at: number; notes: Note[] }
  | { v: 1; t: 'arrived'; trip: string };

export const MAX_NOTE = 500;
/** Notes carried on one trip. */
export const MAX_CARRY = 5;

const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x < 1e14;
const blockOf = (x: unknown): Block | null => (BLOCKS.includes(x as Block) ? (x as Block) : null);

/** Plain text on a few lines at most: no control or direction-changing characters. Null when empty or too long. */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > MAX_NOTE * 2) return null;
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim();
  return text && text.length <= MAX_NOTE ? text : null;
}

export function parseNote(raw: unknown): Note | null {
  const { id, text } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const clean = cleanNote(text);
  return isId(id) && clean !== null ? { id, text: clean } : null;
}

export function parseTravelMessage(raw: unknown): TravelMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== 1) return null;
  if (m.t === 'hello') {
    if (typeof m.here !== 'boolean' || !isTime(m.at)) return null;
    if (m.blocked !== null && blockOf(m.blocked) === null) return null;
    return { v: 1, t: 'hello', here: m.here, at: m.at, blocked: blockOf(m.blocked), arrived: isId(m.arrived) ? m.arrived : null, welcome: m.welcome === true, news: m.news === true, reminders: m.reminders === true, memory: m.memory === true };
  }
  if (!isId(m.trip)) return null;
  const trip = m.trip;
  switch (m.t) {
    case 'offer':
    case 'yes':
    case 'coming':
    case 'arrived':
      return { v: 1, t: m.t, trip };
    case 'no':
      return { v: 1, t: 'no', trip, why: blockOf(m.why) };
    case 'call':
      return isTime(m.at) ? { v: 1, t: 'call', trip, at: m.at } : null;
    case 'depart': {
      if (!isTime(m.at) || !Array.isArray(m.notes) || m.notes.length > MAX_CARRY) return null;
      const notes: Note[] = [];
      for (const n of m.notes as unknown[]) {
        const note = parseNote(n);
        if (!note) return null;
        notes.push(note);
      }
      return { v: 1, t: 'depart', trip, at: m.at, notes };
    }
    default:
      return null;
  }
}
