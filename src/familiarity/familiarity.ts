/**
 * What a character remembers about time spent with its owner (M9.5, `COMPANIONSHIP.md` §E): counts and
 * dates, nothing else. It may sway which habit comes up and earn a small greeting; it never changes traits.
 * Pure: the host gives the time and keeps the text. Being away costs nothing: nothing here fades with time.
 *
 * The owner's devices may share it (docs/TRAVEL.md). `merge` gives the same result in any order and however
 * often, which is why days are kept as dates and interactions per device.
 */
export const PASTIMES = ['ball', 'lively', 'calm'] as const;
/** What the owner does with it: catch; tickling, squishing and throwing; petting. */
export type Pastime = (typeof PASTIMES)[number];

export interface Familiarity {
  v: 2;
  /** When it was last told to forget, wall-clock ms. The later one wins: what's older is gone everywhere. */
  epoch: number;
  /** When the owner was last with it, wall-clock ms; 0 = never. */
  lastSeen: number;
  /** The latest days on which they met (YYYY-MM-DD, oldest first), and how many there were before those. */
  met: string[];
  metBefore: number;
  /** How often the owner did something with it, roughly, by device (a random name for each). */
  interactions: Record<string, number>;
  /** The latest days with play, oldest first, and what was played. */
  days: Array<{ day: string; played: Pastime[] }>;
  favourite: Pastime | null;
  /** When each habit last ran, wall-clock ms. */
  habits: Record<string, number>;
}

/** Days with play that count toward a favourite. */
export const KEPT_DAYS = 30;
export const KEPT_MET = 60;
/** A favourite needs this many days… */
export const FAVOURITE_DAYS = 4;
/** …and this many more than anything else, also to take over from an earlier favourite. */
export const FAVOURITE_LEAD = 2;
/** Away at least this long: a small greeting. */
export const GREET_AFTER_MS = 8 * 3_600_000;
const MAX_HABITS = 60;
const MAX_DEVICES = 16;

export const fresh = (epoch = 0): Familiarity => ({ v: 2, epoch, lastSeen: 0, met: [], metBefore: 0, interactions: {}, days: [], favourite: null, habits: {} });

export function dayOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x < 1e14;
const isPastime = (x: unknown): x is Pastime => PASTIMES.includes(x as Pastime);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? (x as unknown[]) : []);
/** Always written the same way, so that equal memories are equal texts. */
const sorted = (r: Record<string, number>, keep: number) => Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, keep));
const inOrder = (played: Iterable<Pastime>) => PASTIMES.filter((p) => new Set(played).has(p));

function read(raw: string | null | undefined): Record<string, unknown> | null {
  try {
    const s = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    return typeof s === 'object' && s !== null && (s.v === 1 || s.v === 2) ? s : null;
  } catch {
    return null;
  }
}

/** Rebuilt field by field. A damaged field starts over; so does everything if it can't be read at all. */
export function parseFamiliarity(raw: string | null | undefined): Familiarity {
  return rebuild(read(raw)) ?? fresh();
}

/** From another device. Null: unreadable, or another version. Nothing in it may be later than now. */
export function parseShared(raw: string, now: number): Familiarity | null {
  const s = read(raw);
  const f = s?.v === 2 ? rebuild(s) : null;
  if (!f || f.epoch > now + 86_400_000) return null;
  const today = dayOf(new Date(now + 86_400_000)); // it may be tomorrow there
  const habits = Object.fromEntries(Object.entries(f.habits).map(([id, at]) => [id, Math.min(at, now)]));
  return { ...f, lastSeen: Math.min(f.lastSeen, now), met: f.met.filter((d) => d <= today), days: f.days.filter((d) => d.day <= today), habits };
}

function rebuild(s: Record<string, unknown> | null): Familiarity | null {
  if (!s) return null;
  const out = fresh();
  if (isTime(s.epoch)) out.epoch = s.epoch;
  if (isTime(s.lastSeen)) out.lastSeen = s.lastSeen;
  if (s.v === 1) {
    // One device, a count and the latest day.
    if (isTime(s.interactions) && s.interactions) out.interactions = { before: s.interactions };
    if (isTime(s.daysTogether) && s.daysTogether > 0 && isDay(s.lastDay)) [out.metBefore, out.met] = [s.daysTogether - 1, [s.lastDay]];
  } else {
    if (isTime(s.metBefore)) out.metBefore = s.metBefore;
    out.met = [...new Set(list(s.met).filter(isDay))].sort().slice(-KEPT_MET);
    if (typeof s.interactions === 'object' && s.interactions !== null) out.interactions = sorted(Object.fromEntries(Object.entries(s.interactions).filter(([id, n]) => /^[\w-]{1,40}$/.test(id) && isTime(n))) as Record<string, number>, MAX_DEVICES);
  }
  const days = new Map<string, Pastime[]>();
  for (const x of list(s.days)) {
    const { day, played } = (x ?? {}) as Record<string, unknown>;
    const known = inOrder(list(played).filter(isPastime));
    if (isDay(day) && known.length) days.set(day, known);
  }
  out.days = latest(days);
  if (isPastime(s.favourite)) out.favourite = s.favourite;
  if (typeof s.habits === 'object' && s.habits !== null) out.habits = sorted(Object.fromEntries(Object.entries(s.habits).filter(([id, at]) => /^[a-z][a-z-]{0,39}$/.test(id) && isTime(at))) as Record<string, number>, MAX_HABITS);
  return out;
}

const latest = (days: Map<string, Pastime[]>): Familiarity['days'] =>
  [...days].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEPT_DAYS).map(([day, played]) => ({ day, played }));

/** Two devices' memories of the same time. */
export function merge(a: Familiarity, b: Familiarity): Familiarity {
  if (a.epoch !== b.epoch) return a.epoch > b.epoch ? a : b;
  const most = (x: Record<string, number>, y: Record<string, number>, keep: number) => {
    const out = { ...x };
    for (const [k, n] of Object.entries(y)) out[k] = Math.max(out[k] ?? 0, n);
    return sorted(out, keep);
  };
  // Days one of them has already let go of are in its count: not again.
  const from = [a, b].filter((f) => f.metBefore > 0 && f.met.length).map((f) => f.met[0]!).sort().at(-1) ?? '';
  const met = [...new Set([...a.met, ...b.met])].filter((d) => d >= from).sort();
  const over = Math.max(0, met.length - KEPT_MET);
  const days = new Map(a.days.map((d) => [d.day, d.played]));
  for (const d of b.days) days.set(d.day, inOrder([...(days.get(d.day) ?? []), ...d.played]));
  const kept = latest(days);
  const count = (p: Pastime | null) => (p ? kept.filter((d) => d.played.includes(p)).length : -1);
  // They may have had different favourites: the one played more, unless the days together say otherwise.
  const before = [a.favourite, b.favourite].sort((p, q) => count(q) - count(p) || PASTIMES.indexOf(p!) - PASTIMES.indexOf(q!))[0]!;
  return {
    v: 2,
    epoch: a.epoch,
    lastSeen: Math.max(a.lastSeen, b.lastSeen),
    met: met.slice(over),
    metBefore: Math.max(a.metBefore, b.metBefore) + over,
    interactions: most(a.interactions, b.interactions, MAX_DEVICES),
    days: kept,
    favourite: favouriteOf(kept, before),
    habits: most(a.habits, b.habits, MAX_HABITS),
  };
}

/** The owner is with it now. */
export function met(f: Familiarity, now: Date): Familiarity {
  const day = dayOf(now);
  const out = { ...f, lastSeen: Math.max(f.lastSeen, now.getTime()) };
  if (f.met.includes(day) || (f.met.length && day < f.met[0]!)) return out;
  const all = [...f.met, day].sort();
  const over = Math.max(0, all.length - KEPT_MET);
  return { ...out, met: all.slice(over), metBefore: f.metBefore + over };
}

/** Time for a small greeting: they've met before, and not for a while. */
export const greets = (f: Familiarity, now: Date): boolean => f.lastSeen > 0 && now.getTime() - f.lastSeen >= GREET_AFTER_MS;

/** The owner did something with it on `device`; `pastime` if it was play. Once a day counts as much as twenty times. */
export function interacted(f: Familiarity, now: Date, device: string, pastime?: Pastime): Familiarity {
  const out = { ...met(f, now), interactions: sorted({ ...f.interactions, [device]: (f.interactions[device] ?? 0) + 1 }, MAX_DEVICES) };
  if (!pastime) return out;
  const day = dayOf(now);
  const days = new Map(f.days.map((d) => [d.day, d.played]));
  if (days.get(day)?.includes(pastime)) return out;
  days.set(day, inOrder([...(days.get(day) ?? []), pastime]));
  out.days = latest(days);
  out.favourite = favouriteOf(out.days, f.favourite);
  return out;
}

function favouriteOf(days: Familiarity['days'], now: Pastime | null): Pastime | null {
  const count = (p: Pastime) => days.filter((d) => d.played.includes(p)).length;
  const [first, second] = [...PASTIMES].sort((a, b) => count(b) - count(a));
  return count(first!) >= FAVOURITE_DAYS && count(first!) - count(second!) >= FAVOURITE_LEAD ? first! : now;
}

export const daysTogether = (f: Familiarity): number => f.metBefore + f.met.length;
export const interactionsOf = (f: Familiarity): number => Object.values(f.interactions).reduce((a, b) => a + b, 0);

const NAMES: Record<Pastime, string> = { ball: 'playing catch', lively: 'being tickled, squished and thrown', calm: 'being petted' };

/** Everything kept, in words, for the owner to see. `when` writes a date. */
export function describeFamiliarity(f: Familiarity, when: (at: Date) => string): string[] {
  if (!f.lastSeen) return ['Nothing yet.'];
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
  const played = PASTIMES.map((p) => ({ p, days: f.days.filter((d) => d.played.includes(p)).length })).filter((x) => x.days);
  const habits = Object.keys(f.habits).length;
  return [
    `Last with you: ${when(new Date(f.lastSeen))}.`,
    `${n(daysTogether(f), 'day')} together. You did something with it about ${n(interactionsOf(f), 'time')}.`,
    ...(played.length ? [`Of the last ${n(f.days.length, 'day')} with play: ${played.map((x) => `${NAMES[x.p]} on ${x.days}`).join(', ')}.`] : []),
    f.favourite ? `Its favourite: ${NAMES[f.favourite]}.` : 'No favourite yet: that takes days.',
    ...(habits ? [`When it last did each of ${n(habits, 'thing')} it does by itself, so it doesn’t repeat them.`] : []),
  ];
}
