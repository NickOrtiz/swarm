/**
 * What a character remembers about time spent with its owner (M9.5, `COMPANIONSHIP.md` §E): counts and
 * dates, nothing else. It may sway which habit comes up and earn a small greeting; it never changes traits.
 * Pure: the host gives the time and keeps the text. Being away costs nothing: nothing here fades with time.
 */
export const PASTIMES = ['ball', 'lively', 'calm'] as const;
/** What the owner does with it: catch; tickling, squishing and throwing; petting. */
export type Pastime = (typeof PASTIMES)[number];

export interface Familiarity {
  v: 1;
  /** When the owner was last with it, wall-clock ms; 0 = never. */
  lastSeen: number;
  /** Days on which they met, and the latest of them (YYYY-MM-DD). */
  daysTogether: number;
  lastDay: string;
  /** How often the owner did something with it, roughly. */
  interactions: number;
  /** The latest days with play, oldest first, and what was played. */
  days: Array<{ day: string; played: Pastime[] }>;
  favourite: Pastime | null;
  /** When each habit last ran, wall-clock ms. */
  habits: Record<string, number>;
}

/** Days with play that count toward a favourite. */
export const KEPT_DAYS = 30;
/** A favourite needs this many days… */
export const FAVOURITE_DAYS = 4;
/** …and this many more than anything else, also to take over from an earlier favourite. */
export const FAVOURITE_LEAD = 2;
/** Away at least this long: a small greeting. */
export const GREET_AFTER_MS = 8 * 3_600_000;
const MAX_HABITS = 60;

export const fresh = (): Familiarity => ({ v: 1, lastSeen: 0, daysTogether: 0, lastDay: '', interactions: 0, days: [], favourite: null, habits: {} });

export function dayOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x < 1e14;
const isPastime = (x: unknown): x is Pastime => PASTIMES.includes(x as Pastime);

/** Rebuilt field by field. A damaged field starts over; so does everything if it can't be read at all. */
export function parseFamiliarity(raw: string | null | undefined): Familiarity {
  const out = fresh();
  let s: Record<string, unknown> | null;
  try {
    s = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
  } catch {
    return out;
  }
  if (typeof s !== 'object' || s === null || s.v !== 1) return out;
  if (isTime(s.lastSeen)) out.lastSeen = s.lastSeen;
  if (isTime(s.interactions)) out.interactions = s.interactions;
  if (isTime(s.daysTogether) && isDay(s.lastDay)) [out.daysTogether, out.lastDay] = [s.daysTogether, s.lastDay];
  const days = new Map<string, Pastime[]>();
  for (const x of Array.isArray(s.days) ? (s.days as unknown[]) : []) {
    const { day, played } = (x ?? {}) as Record<string, unknown>;
    const known = Array.isArray(played) ? [...new Set(played.filter(isPastime))] : [];
    if (isDay(day) && known.length) days.set(day, known);
  }
  out.days = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEPT_DAYS).map(([day, played]) => ({ day, played }));
  if (isPastime(s.favourite)) out.favourite = s.favourite;
  if (typeof s.habits === 'object' && s.habits !== null) {
    for (const [id, at] of Object.entries(s.habits).slice(0, MAX_HABITS)) if (/^[a-z][a-z-]{0,39}$/.test(id) && isTime(at)) out.habits[id] = at;
  }
  return out;
}

/** The owner is with it now. */
export function met(f: Familiarity, now: Date): Familiarity {
  const day = dayOf(now);
  return { ...f, lastSeen: Math.max(f.lastSeen, now.getTime()), ...(day > f.lastDay ? { daysTogether: f.daysTogether + 1, lastDay: day } : {}) };
}

/** Time for a small greeting: they've met before, and not for a while. */
export const greets = (f: Familiarity, now: Date): boolean => f.lastSeen > 0 && now.getTime() - f.lastSeen >= GREET_AFTER_MS;

/** The owner did something with it; `pastime` if it was play. Once a day counts as much as twenty times. */
export function interacted(f: Familiarity, now: Date, pastime?: Pastime): Familiarity {
  const out = { ...met(f, now), interactions: f.interactions + 1 };
  if (!pastime) return out;
  const day = dayOf(now);
  const today = f.days.find((d) => d.day === day);
  if (today?.played.includes(pastime)) return out;
  out.days = [...f.days.filter((d) => d !== today), { day, played: [...(today?.played ?? []), pastime] }].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-KEPT_DAYS);
  out.favourite = favouriteOf(out.days, f.favourite);
  return out;
}

function favouriteOf(days: Familiarity['days'], now: Pastime | null): Pastime | null {
  const count = (p: Pastime) => days.filter((d) => d.played.includes(p)).length;
  const [first, second] = [...PASTIMES].sort((a, b) => count(b) - count(a));
  return count(first!) >= FAVOURITE_DAYS && count(first!) - count(second!) >= FAVOURITE_LEAD ? first! : now;
}

const NAMES: Record<Pastime, string> = { ball: 'playing catch', lively: 'being tickled, squished and thrown', calm: 'being petted' };

/** Everything kept, in words, for the owner to see. `when` writes a date. */
export function describeFamiliarity(f: Familiarity, when: (at: Date) => string): string[] {
  if (!f.lastSeen) return ['Nothing yet.'];
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
  const played = PASTIMES.map((p) => ({ p, days: f.days.filter((d) => d.played.includes(p)).length })).filter((x) => x.days);
  const habits = Object.keys(f.habits).length;
  return [
    `Last with you: ${when(new Date(f.lastSeen))}.`,
    `${n(f.daysTogether, 'day')} together. You did something with it about ${n(f.interactions, 'time')}.`,
    ...(played.length ? [`Of the last ${n(f.days.length, 'day')} with play: ${played.map((x) => `${NAMES[x.p]} on ${x.days}`).join(', ')}.`] : []),
    f.favourite ? `Its favourite: ${NAMES[f.favourite]}.` : 'No favourite yet: that takes days.',
    ...(habits ? [`When it last did each of ${n(habits, 'thing')} it does by itself, so it doesn’t repeat them.`] : []),
  ];
}
