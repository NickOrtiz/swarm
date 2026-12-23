import { cleanNote, MAX_CARRY, parseNote, parseTravelMessage, type Block, type Note, type TravelMessage } from './messages';

/**
 * One device's half of "one character between the owner's devices" (docs/TRAVEL.md). It decides whether
 * the character shows here, and hands it over when it is called or sent elsewhere. Pure logic: the host
 * gives it the time and a way to send, and plays the leaving and arriving. Knows no character.
 *
 * - Handing over: offer → yes → (leaves the screen) → depart → arrived. Until "arrived", the sender still
 *   answers for it: if nothing comes back, it reappears here.
 * - Two showing (devices that had lost touch, or a lost message): the one used last keeps it.
 * - A device that hears nobody works alone.
 */
export const HELLO_MS = 1500;
/** Silent this long: out of touch. */
export const SILENT_MS = 5000;
export const ANSWER_MS = 1200;
export const ARRIVE_MS = 3500;
/** After a failed trip, waiting messages hold off this long before the next try. */
export const RETRY_MS = 10_000;
/** Travelling on its own: to a device used this recently… */
export const RECENT_MS = 10 * 60_000;
/** …from one the owner has stepped away from this long, */
export const AWAY_MS = 2 * 60_000;
/** where it has been, undisturbed, for at least this long. */
export const STAY_MS = 10 * 60_000;
/** Then it takes about this long to feel like it. */
export const MOOD_MS = 3 * 60_000;
const MAX_WAITING = 20;
/** More unread than this, and the oldest go. */
const MAX_UNREAD = 50;

export type Why = Block | 'out-of-touch' | 'no-answer' | 'not-here' | 'busy' | 'unknown';

export type TravelEvent =
  /** Play leaving, toward that device. */
  | { type: 'leave'; to: string; carrying: boolean }
  /** Play arriving. `from` null: nobody had it (or they didn't answer), so it simply comes out. */
  | { type: 'arrive'; from: string | null; notes: Note[] }
  /** The trip failed: it comes back in from where it went. `own`: going was its own idea. */
  | { type: 'back'; from: string; why: Why; own: boolean }
  /** It didn't go. */
  | { type: 'refused'; to: string; why: Why }
  /** Messages for a device where it is already showing. */
  | { type: 'notes'; notes: Note[] };

export interface TravelerOptions {
  id: string;
  peers: readonly string[];
  send(to: string, message: TravelMessage): void;
  /** A fresh id, never repeated, also across restarts. */
  newId(): string;
  /** How long leaving takes to play, ms. */
  leaveMs: number;
  /** Why the character can't come here now, if it can't (locked, quiet, …). */
  blocked(): Block | null;
  /** The owner is using it right now: it doesn't leave on its own. */
  busy(): boolean;
  on(event: TravelEvent): void;
  /** Travelling on its own is on here, and the owner last used this device this long ago, ms. Null: off, or not known. */
  idle?(): number | null;
  /** Something keeps it here for now (a running timer). */
  tied?(): boolean;
  /** This device takes the others' news from other programs. */
  news?(): boolean;
  /** This device shows reminders set on the others. */
  reminders?(): boolean;
  /** This device shares what the character remembers. */
  memory?(): boolean;
  /** 0 to 1, for when it feels like going. */
  random?(): number;
  /** Other timings, for trying it out. */
  own?: { recentMs: number; awayMs: number; stayMs: number; moodMs: number };
  /** What `saved` last gave, from before a restart. Unreadable: starts afresh. */
  restore?: string | null;
  /** It's on this screen already (the connection opened after it came out). */
  here?: boolean;
  /** It was put away here before. */
  dismissed?: boolean;
  /** How often to say hello, ms; out of touch after about three missed. */
  helloMs?: number;
  /** Keep this for the next start. Called before anything that relies on it is sent. */
  saved?(state: string): void;
}

export interface WaitingNote extends Note {
  to: string;
}

export type Phase = 'away' | 'calling' | 'here' | 'offering' | 'leaving' | 'sent';

interface Peer {
  heard: number;
  here: boolean;
  at: number;
  blocked: Block | null;
  welcome: boolean;
  news: boolean;
  reminders: boolean;
  memory: boolean;
}

interface Trip {
  id: string;
  to: string;
  at: number;
  notes: WaitingNote[];
  until: number;
  /** Its own idea, not the owner's: if it comes to nothing, nothing is said. */
  own?: boolean;
}

export class Traveler {
  private now = 0;
  private phase_: Phase = 'away';
  /** When it was last used here: the newest wins if two devices show it. */
  private at = 0;
  private dismissed = false;
  private open = true;
  private helloAt = -Infinity;
  private newest = 0;
  private readonly peers = new Map<string, Peer>();
  private trip: Trip | null = null;
  /** Said yes to a visit; the character should turn up shortly. */
  private expecting: { id: string; from: string; until: number } | null = null;
  private lastArrived: string | null = null;
  private got = new Set<string>();
  /** Brought here, and not yet acknowledged by the owner. */
  private inbox: Note[] = [];
  private outbox: WaitingNote[] = [];
  private retryAt = 0;
  /** Here undisturbed since then. Null: from the next update. */
  private settled: number | null = null;
  private moodAt = 0;

  constructor(private readonly o: TravelerOptions) {
    for (const p of o.peers) this.peers.set(p, { heard: -Infinity, here: false, at: 0, blocked: null, welcome: false, news: false, reminders: false, memory: false });
    if (o.here) this.phase_ = 'here';
    this.dismissed = o.dismissed ?? false;
    const s = parseSaved(o.restore);
    if (!s) return;
    this.at = this.newest = s.at;
    this.outbox = s.waiting.filter((n) => this.peers.has(n.to));
    this.inbox = s.unread;
    this.got = new Set(s.got);
    this.lastArrived = s.lastArrived;
  }

  get phase(): Phase {
    return this.phase_;
  }

  get isDismissed(): boolean {
    return this.dismissed;
  }

  /** On this screen now, leaving included. */
  get here(): boolean {
    return this.phase_ === 'here' || this.phase_ === 'offering' || this.phase_ === 'leaving';
  }

  /** Messages still here: not the ones it is carrying right now. */
  get waiting(): readonly WaitingNote[] {
    const carried = this.phase_ === 'leaving' || this.phase_ === 'sent' ? this.trip?.notes : undefined;
    return carried ? this.outbox.filter((n) => !carried.includes(n)) : this.outbox;
  }

  /** Messages brought here that the owner hasn't acknowledged: show them again after a restart. */
  get unread(): readonly Note[] {
    return this.inbox;
  }

  /** The owner has seen what was brought here. */
  read(): void {
    if (!this.inbox.length) return;
    this.inbox = [];
    this.save();
  }

  /** The other devices as last heard from. */
  others(): Array<{ id: string; inTouch: boolean; here: boolean; blocked: Block | null }> {
    return [...this.peers].map(([id, p]) => ({ id, inTouch: this.inTouch(p), here: this.inTouch(p) && p.here, blocked: p.blocked }));
  }

  /** Call often (every frame, or a few times a second), with wall-clock ms. */
  update(now: number): void {
    this.now = now;
    const trip = this.trip;
    if (this.expecting && now >= this.expecting.until) this.expecting = null;
    if (trip && now >= trip.until) {
      if (this.phase_ === 'offering') this.stay('no-answer');
      else if (this.phase_ === 'calling') this.appear(null, trip.at, []); // whoever had it didn't answer
      else if (this.phase_ === 'leaving') {
        this.phase_ = 'sent';
        trip.until = now + ARRIVE_MS;
        this.send(trip.to, { v: 1, t: 'depart', trip: trip.id, at: trip.at, notes: trip.notes.map(({ id, text }) => ({ id, text })) });
      } else if (this.phase_ === 'sent') this.comeBack('no-answer');
    }
    if (this.phase_ === 'here' && this.outbox.length && now >= this.retryAt && !this.o.busy()) {
      const next = this.outbox.find((n) => this.cantGo(n.to) === null);
      if (next) this.start(next.to);
    }
    this.maybeWander();
    if (now - this.helloAt >= (this.o.helloMs ?? HELLO_MS)) this.hello();
  }

  /** The owner wants it here. Works with nobody in touch. */
  summon(): void {
    this.dismissed = false;
    if (this.here) return this.used();
    if (this.phase_ === 'calling') return;
    const at = this.nextAt();
    const holder = [...this.peers].filter(([, p]) => this.inTouch(p) && p.here).sort((a, b) => b[1].at - a[1].at)[0];
    if (!holder) return this.appear(null, at, []);
    this.phase_ = 'calling';
    this.trip = { id: this.o.newId(), to: holder[0], at, notes: [], until: this.now + ANSWER_MS };
    this.send(holder[0], { v: 1, t: 'call', trip: this.trip.id, at });
  }

  /** The owner put it away here. It doesn't come back by itself. */
  dismiss(): void {
    this.dismissed = true;
    this.phase_ = 'away';
    this.trip = null;
    this.expecting = null;
    this.hello();
  }

  /** The owner did something with it here. */
  used(): void {
    this.settled = this.now;
    if (this.phase_ === 'here') this.at = Math.max(this.at, this.now);
  }

  /** Something others should know changed (locked, quiet, …). */
  changed(): void {
    this.hello();
  }

  /** Off (or privacy stop): says it's gone from here, then neither sends nor listens. */
  setOpen(open: boolean): void {
    if (open === this.open) return;
    if (!open) this.dismiss();
    this.open = open;
    for (const p of this.peers.values()) p.heard = -Infinity;
    if (open) this.hello();
  }

  /** Send it to another device. Null: on its way (a refusal may still follow, as an event). */
  go(to: string): Why | null {
    if (this.phase_ !== 'here') return this.here ? 'busy' : 'not-here';
    const why = this.cantGo(to);
    if (why === null) this.start(to);
    return why;
  }

  /** Have it carry a message. It goes now if it can; otherwise the message waits here, in `waiting`. */
  tell(to: string, raw: string): { ok: false; error: 'text' | 'full' | Why } | { ok: true; going: boolean; why: Why | null } {
    if (!this.peers.has(to)) return { ok: false, error: 'unknown' };
    if (!this.here) return { ok: false, error: 'not-here' };
    const text = cleanNote(raw);
    if (text === null) return { ok: false, error: 'text' };
    if (this.outbox.length >= MAX_WAITING) return { ok: false, error: 'full' };
    this.outbox.push({ id: this.o.newId(), to, text });
    this.save();
    const why = this.go(to);
    return { ok: true, going: why === null, why };
  }

  /** Take back a message that hasn't left yet. */
  cancelNote(id: string): boolean {
    if (this.trip?.notes.some((n) => n.id === id)) return false;
    const n = this.outbox.length;
    this.outbox = this.outbox.filter((x) => x.id !== id);
    if (this.outbox.length === n) return false;
    this.save();
    return true;
  }

  /** `from` comes from the connection. The message is untrusted. */
  receive(from: string, raw: unknown): void {
    const peer = this.peers.get(from);
    const m = parseTravelMessage(raw);
    if (!this.open || !peer || !m) return;
    const trip = this.trip?.to === from ? this.trip : null;
    const back = !this.inTouch(peer);
    peer.heard = this.now;
    if ('at' in m) this.newest = Math.max(this.newest, m.at);
    switch (m.t) {
      case 'hello': {
        Object.assign(peer, { here: m.here, at: m.at, blocked: m.blocked, welcome: m.welcome, news: m.news, reminders: m.reminders, memory: m.memory });
        if (back) this.hello(); // it may not know about this device yet either
        if (trip && this.phase_ === 'sent' && m.arrived === trip.id) return this.delivered(trip);
        if (!m.here) return;
        // Two of them: the one used last stays.
        if ((this.phase_ === 'here' || this.phase_ === 'offering') && this.newer(m.at, from)) {
          this.phase_ = 'away';
          this.trip = null;
          this.o.on({ type: 'leave', to: from, carrying: false });
          this.hello();
        }
        return;
      }
      case 'offer': {
        const why = this.cantCome();
        if (why !== null || this.phase_ !== 'away') return this.send(from, { v: 1, t: 'no', trip: m.trip, why });
        this.expecting = { id: m.trip, from, until: this.now + ANSWER_MS + this.o.leaveMs + ARRIVE_MS };
        return this.send(from, { v: 1, t: 'yes', trip: m.trip });
      }
      case 'yes':
        if (trip?.id === m.trip && this.phase_ === 'offering') this.leave(trip);
        return;
      case 'no':
        if (trip?.id !== m.trip) return;
        if (this.phase_ === 'offering') this.stay(m.why ?? 'busy');
        else if (this.phase_ === 'sent') this.comeBack(m.why ?? 'busy');
        return;
      case 'call':
        if (this.phase_ !== 'here' && this.phase_ !== 'offering') return; // the caller stops waiting by itself
        this.trip = { id: m.trip, to: from, at: Math.max(m.at, this.at + 1), notes: this.notesFor(from), until: 0 };
        this.send(from, { v: 1, t: 'coming', trip: m.trip });
        return this.leave(this.trip);
      case 'coming':
        if (trip?.id === m.trip && this.phase_ === 'calling') trip.until = this.now + this.o.leaveMs + ARRIVE_MS;
        return;
      case 'depart':
        return this.departed(from, m);
      case 'arrived':
        if (trip?.id === m.trip && this.phase_ === 'sent') this.delivered(trip);
        return;
    }
  }

  private departed(from: string, m: Extract<TravelMessage, { t: 'depart' }>): void {
    const ack = () => this.send(from, { v: 1, t: 'arrived', trip: m.trip });
    if (m.trip === this.lastArrived) return ack();
    if (this.phase_ === 'here') {
      // It already came out here (the answer was slow): take the messages, nothing to play.
      this.lastArrived = m.trip;
      this.at = Math.max(this.at, m.at);
      const notes = this.fresh(m.notes);
      this.save(); // before the sender lets go of them
      if (notes.length) this.o.on({ type: 'notes', notes });
      return ack();
    }
    const called = this.phase_ === 'calling' && this.trip?.id === m.trip;
    const expected = this.expecting?.id === m.trip && this.expecting.from === from && this.cantCome() === null;
    if (!called && !expected) return this.send(from, { v: 1, t: 'no', trip: m.trip, why: this.cantCome() });
    this.lastArrived = m.trip;
    this.at = Math.max(this.at, m.at);
    const notes = this.fresh(m.notes);
    this.save(); // before the sender lets go of them
    ack();
    this.peers.get(from)!.here = false;
    this.appear(from, m.at, notes);
  }

  private appear(from: string | null, at: number, notes: Note[]): void {
    this.phase_ = 'here';
    this.settled = this.now;
    this.at = Math.max(this.at, at);
    this.trip = null;
    this.expecting = null;
    this.dismissed = false;
    this.o.on({ type: 'arrive', from, notes });
    this.hello();
  }

  /** Now and then, by itself, to a device the owner has used recently: never from one in use, or with something to do here. */
  private maybeWander(): void {
    const { stayMs, moodMs } = this.own;
    if (this.phase_ !== 'here') return;
    this.settled ??= this.now;
    const since = Math.min(this.now - this.moodAt, 5000);
    if (since < 1000) return;
    this.moodAt = this.now;
    if (this.now - this.settled < stayMs) return;
    if ((this.o.random ?? Math.random)() < 1 - Math.exp(-since / moodMs)) this.seekOwner();
  }

  /** Where it could go by itself now: the owner has stepped away from here, and used those recently.
   *  `taking`: only where that is shared too. */
  elsewhere(taking?: 'news' | 'reminders'): string[] {
    if (this.phase_ !== 'here' || this.inbox.length || this.outbox.length || this.o.busy() || this.o.tied?.()) return [];
    const idle = this.o.idle?.() ?? null;
    if (idle === null || idle < this.own.awayMs) return [];
    // Quiet and focus mean no ideas of its own. A locked screen is a fine moment to leave.
    const blocked = this.o.blocked();
    if (blocked !== null && blocked !== 'locked') return [];
    return [...this.peers].filter(([, p]) => this.inTouch(p) && p.welcome && !p.here && p.blocked === null && (!taking || p[taking])).map(([id]) => id);
  }

  /** Go to the owner now, by itself, without waiting for the mood. False: there's nowhere to go. */
  seekOwner(taking?: 'news' | 'reminders'): boolean {
    const to = this.elsewhere(taking);
    if (!to.length) return false;
    this.start(to[Math.min(to.length - 1, Math.floor((this.o.random ?? Math.random)() * to.length))]!, true);
    return true;
  }

  /** The device that has it, if that one takes news. */
  newsHolder(): string | null {
    if (this.phase_ !== 'away') return null;
    return [...this.peers].find(([, p]) => this.inTouch(p) && p.here && p.news)?.[0] ?? null;
  }

  /** The device that has it, if reminders can be shown there: one that's locked or stopped has nobody looking. */
  reminderHolder(): string | null {
    if (this.phase_ !== 'away') return null;
    const unseen: ReadonlyArray<Block | null> = ['locked', 'asleep', 'stopped'];
    return [...this.peers].find(([, p]) => this.inTouch(p) && p.here && p.reminders && !unseen.includes(p.blocked))?.[0] ?? null;
  }

  /** Devices in touch that share what the character remembers, wherever it is. */
  sharingMemory(): string[] {
    return [...this.peers].filter(([, p]) => this.inTouch(p) && p.memory).map(([id]) => id);
  }

  /** The owner is known to be using this device: only with travelling on its own on. */
  get attended(): boolean {
    const idle = this.o.idle?.() ?? null;
    return idle !== null && idle < this.own.awayMs;
  }

  private get own(): NonNullable<TravelerOptions['own']> {
    return this.o.own ?? { recentMs: RECENT_MS, awayMs: AWAY_MS, stayMs: STAY_MS, moodMs: MOOD_MS };
  }

  private start(to: string, own = false): void {
    this.phase_ = 'offering';
    this.trip = { id: this.o.newId(), to, at: this.nextAt(), notes: this.notesFor(to), until: this.now + ANSWER_MS, own };
    this.send(to, { v: 1, t: 'offer', trip: this.trip.id });
  }

  private leave(trip: Trip): void {
    this.phase_ = 'leaving';
    trip.until = this.now + this.o.leaveMs;
    this.o.on({ type: 'leave', to: trip.to, carrying: trip.notes.length > 0 });
  }

  private stay(why: Why): void {
    const { to, own } = this.trip!;
    this.settled = this.now;
    this.phase_ = 'here';
    this.trip = null;
    this.retryAt = this.now + RETRY_MS;
    if (!own) this.o.on({ type: 'refused', to, why });
  }

  private comeBack(why: Why): void {
    const { to: from, own = false } = this.trip!;
    this.settled = this.now;
    this.phase_ = 'here';
    this.trip = null;
    this.retryAt = this.now + RETRY_MS;
    this.o.on({ type: 'back', from, why, own });
    this.hello();
  }

  private delivered(trip: Trip): void {
    this.phase_ = 'away';
    this.trip = null;
    this.outbox = this.outbox.filter((n) => !trip.notes.includes(n));
    if (trip.notes.length) this.save();
    this.hello();
  }

  private notesFor(to: string): WaitingNote[] {
    return this.outbox.filter((n) => n.to === to).slice(0, MAX_CARRY);
  }

  /** Messages not shown here before (a trip can be repeated when its answer was lost). */
  private fresh(notes: Note[]): Note[] {
    const out = notes.filter((n) => !this.got.has(n.id));
    for (const n of out) this.got.add(n.id);
    this.inbox = [...this.inbox, ...out].slice(-MAX_UNREAD);
    while (this.got.size > 200) this.got.delete(this.got.values().next().value!);
    return out;
  }

  private save(): void {
    this.o.saved?.(JSON.stringify({ v: 1, at: this.at, waiting: this.outbox, unread: this.inbox, got: [...this.got], lastArrived: this.lastArrived }));
  }

  private cantCome(): Block | null {
    return this.o.blocked() ?? (this.dismissed ? 'dismissed' : null);
  }

  private cantGo(to: string): Why | null {
    const p = this.peers.get(to);
    if (!p) return 'unknown';
    return this.inTouch(p) ? p.blocked : 'out-of-touch';
  }

  private inTouch(p: Peer): boolean {
    return this.open && this.now - p.heard < ((this.o.helloMs ?? HELLO_MS) * SILENT_MS) / HELLO_MS;
  }

  /** Later than any use this device knows of, even if a clock is off. */
  private nextAt(): number {
    return Math.max(this.now, this.newest + 1, this.at + 1);
  }

  private newer(at: number, from: string): boolean {
    return at > this.at || (at === this.at && from > this.o.id);
  }

  private hello(): void {
    this.helloAt = this.now;
    const idle = this.o.idle?.() ?? null;
    const welcome = idle !== null && idle < this.own.recentMs;
    for (const p of this.peers.keys()) this.send(p, { v: 1, t: 'hello', here: this.here, at: this.at, blocked: this.cantCome(), arrived: this.lastArrived, welcome, news: this.o.news?.() ?? false, reminders: this.o.reminders?.() ?? false, memory: this.o.memory?.() ?? false });
  }

  private send(to: string, m: TravelMessage): void {
    if (this.open) this.o.send(to, m);
  }
}

/** Field by field, like a message: a bad entry is dropped, a bad whole starts afresh. */
function parseSaved(raw: string | null | undefined): { at: number; waiting: WaitingNote[]; unread: Note[]; got: string[]; lastArrived: string | null } | null {
  let s: Record<string, unknown>;
  try {
    s = JSON.parse(raw ?? 'null') as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof s !== 'object' || s === null || s.v !== 1) return null;
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const waiting = list(s.waiting).flatMap((x) => {
    const n = parseNote(x);
    const to = (x as { to?: unknown } | null)?.to;
    return n && typeof to === 'string' ? [{ ...n, to }] : [];
  });
  return {
    at: Number.isSafeInteger(s.at) && (s.at as number) >= 0 && (s.at as number) < 1e14 ? (s.at as number) : 0,
    waiting: waiting.slice(0, MAX_WAITING),
    unread: list(s.unread).flatMap((x) => parseNote(x) ?? []).slice(-MAX_UNREAD),
    got: list(s.got).filter((x): x is string => typeof x === 'string').slice(-200),
    lastArrived: typeof s.lastArrived === 'string' ? s.lastArrived : null,
  };
}
