import { cleanNote } from './messages';

/**
 * Reminders told where the character is (docs/TRAVEL.md, "Reminders"). A reminder belongs to the device it
 * was set on, and stays there until it has been shown: by that device, or by another one that confirmed it.
 * When in doubt it's shown at home, so it may be told twice, but isn't lost. Pure logic, like `Traveler`.
 */
export interface DueReminder {
  id: number;
  /** When it was due, wall-clock ms. */
  at: number;
  text: string;
}

export type ReminderMessage = { v: 1; t: 'remind'; id: string; items: DueReminder[] } | { v: 1; t: 'reminded'; id: string };

const MAX_ITEMS = 10;
const MAX_TEXT = 200;
/** Not confirmed after this long: send it again… */
export const REMIND_AGAIN_MS = 3000;
/** …and after this long, show it at home. */
export const GIVE_UP_MS = 10_000;
/** How long a trip to the owner may take before home stops waiting for it. */
const TRIP_MS = 15_000;
const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
const isWhole = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

export function parseReminderMessage(raw: unknown): ReminderMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== 1 || !isId(m.id)) return null;
  if (m.t === 'reminded') return { v: 1, t: 'reminded', id: m.id };
  if (m.t !== 'remind' || !Array.isArray(m.items) || !m.items.length || m.items.length > MAX_ITEMS) return null;
  const items: DueReminder[] = [];
  for (const x of m.items as unknown[]) {
    const { id, at, text } = (x ?? {}) as Record<string, unknown>;
    const clean = cleanNote(text);
    if (!isWhole(id) || !isWhole(at) || at >= 1e14 || clean === null || clean.length > MAX_TEXT) return null;
    items.push({ id, at, text: clean });
  }
  return { v: 1, t: 'remind', id: m.id, items };
}

export interface ReminderRelayOptions {
  newId(): string;
  send(to: string, message: ReminderMessage): void;
  /** Where the character is as seen from here: on this screen, settled elsewhere, or on its way. */
  place(): 'here' | 'away' | 'moving';
  /** Nobody can see this screen: it's locked, or dark. */
  locked(): boolean;
  /** The owner is known to be using this device now. */
  attended(): boolean;
  /** The device that has the character, if it takes reminders and someone could see them there. */
  holder(): string | null;
  /** Go to the owner, if they've stepped away from here to a device that takes reminders. False: it can't. */
  seekOwner(): boolean;
  /** Bring the character out here. */
  comeOut(): void;
  /** Show them here. `from`: the device they were set on, null for this one. */
  show(due: DueReminder[], from: string | null): void;
  /** These have been shown, here or elsewhere: they can go from this device's list. */
  done(ids: number[]): void;
}

export class ReminderRelay {
  private held: DueReminder[] = [];
  private readonly finished = new Set<number>();
  private sent: { id: string; to: string; items: DueReminder[]; since: number; at: number } | null = null;
  /** Reminders to show here whatever happens: telling them elsewhere came to nothing. */
  private readonly home = new Set<number>();
  /** Set off for the owner, for these. */
  private trip: { ids: Set<number>; at: number } | null = null;
  private readonly got = new Set<string>();

  constructor(private readonly o: ReminderRelayOptions) {}

  /** Everything due on this device, as often as the host likes: the latest list counts (one may be cancelled). */
  due(list: readonly DueReminder[], now: number): void {
    const over = list.filter((r) => this.finished.has(r.id)).map((r) => r.id);
    if (over.length) this.o.done(over);
    this.held = list.filter((r) => !this.finished.has(r.id));
    this.update(now);
  }

  /** Call often. */
  update(now: number): void {
    if (this.sent) {
      const { to, since, at, items } = this.sent;
      if (now - since < GIVE_UP_MS && this.o.holder() === to) {
        if (now - at >= REMIND_AGAIN_MS) this.post(now);
        return;
      }
      for (const r of items) this.home.add(r.id);
      this.sent = null;
    }
    const place = this.o.place();
    if (!this.held.length || place === 'moving') return;
    const stay = this.held.some((r) => this.home.has(r.id));
    if (place === 'here') {
      const tried = this.held.every((r) => this.trip?.ids.has(r.id));
      if (!stay && !tried && this.o.seekOwner()) {
        this.trip = { ids: new Set(this.held.map((r) => r.id)), at: now };
        return;
      }
      if (!this.o.locked()) this.showHere();
      return;
    }
    const to = stay || this.o.attended() ? null : this.o.holder();
    if (to) {
      this.sent = { id: this.o.newId(), to, items: this.held.slice(0, MAX_ITEMS), since: now, at: now };
      this.post(now);
    } else if (!stay && this.trip && now - this.trip.at < TRIP_MS && !this.o.attended()) {
      return; // it has only just got there
    } else if (!this.o.locked()) this.o.comeOut();
  }

  /** From a paired device (already checked by `parseReminderMessage`). */
  receive(from: string, m: ReminderMessage): void {
    if (m.t === 'reminded') {
      if (this.sent?.id !== m.id || this.sent.to !== from) return;
      const { items } = this.sent;
      this.sent = null;
      this.finish(items);
      return;
    }
    const fresh = m.items.filter((r) => !this.got.has(`${from} ${r.id}`));
    if (fresh.length) {
      // Not where anyone would see it: no answer, and it's shown at home.
      if (this.o.place() !== 'here' || this.o.locked()) return;
      this.o.show(fresh, from);
      for (const r of fresh) this.got.add(`${from} ${r.id}`);
      while (this.got.size > 200) this.got.delete(this.got.values().next().value!);
    }
    this.o.send(from, { v: 1, t: 'reminded', id: m.id });
  }

  private showHere(): void {
    const items = this.held;
    this.o.show(items, null);
    this.finish(items);
  }

  private finish(items: readonly DueReminder[]): void {
    const ids = items.map((r) => r.id);
    for (const id of ids) {
      this.finished.add(id);
      this.home.delete(id);
    }
    while (this.finished.size > 200) this.finished.delete(this.finished.values().next().value!);
    this.held = this.held.filter((r) => !this.finished.has(r.id));
    if (!this.held.length) this.trip = null;
    this.o.done(ids);
  }

  private post(now: number): void {
    const s = this.sent!;
    s.at = now;
    this.o.send(s.to, { v: 1, t: 'remind', id: s.id, items: s.items });
  }
}
