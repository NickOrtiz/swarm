import type { ContextEvent, HeldEvent, Machine } from '../perception/context-events';
import { MemoryRelay, NewsRelay, parseMemoryMessage, parseNewsMessage, parseReminderMessage, parseTravelRequest, placesFrom, ReminderRelay, Traveler, WHY, type Block, type DueReminder, type Note, type TravelEvent, type TravelMessage, type WaitingNote } from '../travel';

/**
 * The companion's side of travelling between the owner's devices (docs/TRAVEL.md): keeps a `Traveler`
 * while the desktop app says the connection is open, and answers "go to…" and "tell…". Without a
 * connection or a paired device there is none, and Mote behaves as it always has.
 */
const HELLO_MS = 4000;
/** ?travel=quick: it feels like going within seconds, whoever is using what (for trying it out). */
const QUICK = { recentMs: Infinity, awayMs: 0, stayMs: 3000, moodMs: 2000 };

export interface TravelHostOptions {
  /** Hand a message to the shell, which signs and sends it. */
  send(to: string, message: string): void;
  /** Put this on disk. Resolves once it's there. */
  save(state: string): Promise<void>;
  newId(): string;
  leaveMs: number;
  /** Why it can't come here now, the screen lock aside. */
  blocked(): Block | null;
  busy(): boolean;
  /** Mote is out on this screen. */
  here(): boolean;
  on(event: TravelEvent): void;
  /** Tell the owner here about something in another program. */
  news(event: ContextEvent, machine?: Machine, age?: number): void;
  /** Nothing on this screen can be seen now (the display is off, say), though Mote may be here. */
  unseen?(): boolean;
  /** Bring Mote out here for a reminder. */
  comeOut?(): void;
  /** Reminders to show here. `from`: the name of the device they were set on, null for this one. */
  remind?(due: DueReminder[], from: string | null): void;
  /** Reminders of this device that have been shown, here or elsewhere. */
  reminded?(ids: number[]): void;
  /** What Mote remembers about time with you, to keep the same on each device. */
  memory?: { state(): string | null; merge(state: string): boolean };
  /** Something keeps it here for now (a running timer). */
  tied?(): boolean;
  /** Travelling on its own at once rather than now and then. */
  quick?: boolean;
}

interface Device {
  id: string;
  name: string;
}

/** The shell's message, rebuilt from known fields. */
export function parseTravelState(raw: unknown): { on: boolean; locked: boolean; me: string | null; name: string; news: boolean; reminders: boolean; memory: boolean; devices: Device[]; idleMs: number | null } | null {
  const m = raw as Record<string, unknown> | null;
  if (typeof m !== 'object' || m === null || !Array.isArray(m.devices)) return null;
  const id = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);
  const devices = (m.devices as Array<Record<string, unknown> | null>).slice(0, 16).flatMap((d) => (d && id(d.id) && typeof d.name === 'string' && d.name && d.name.length <= 80 ? [{ id: d.id, name: d.name }] : []));
  // Only with travelling on its own on; how long since this computer was used.
  const idleMs = m.own === true && typeof m.idle === 'number' && m.idle >= 0 ? m.idle * 1000 : null;
  return { on: m.on === true && id(m.me), locked: m.locked === true, me: id(m.me) ? m.me : null, name: typeof m.name === 'string' ? m.name.slice(0, 80) : '', news: m.news === true, reminders: m.reminders === true, memory: m.memory === true, devices, idleMs };
}

export class TravelHost {
  private traveler: Traveler | null = null;
  private devices: Device[] = [];
  private relay: NewsRelay | null = null;
  private me: Device = { id: '', name: '' };
  /** Claude Code updates are shared between the devices (this one's setting). */
  private shares = false;
  private reminders: ReminderRelay | null = null;
  /** Reminders are told wherever Mote is (this one's setting). */
  private remindsAcross = false;
  private memories: MemoryRelay | null = null;
  private sharesMemory = false;
  private locked = false;
  private idleMs: number | null = null;
  private key = '';
  private dismissed = false;
  private wasBlocked: Block | null = null;
  /** What was last saved. Undefined until `ready`. */
  private saved: string | null | undefined;
  private saveFailed = false;
  /** The latest save: false if it failed. What's said to other devices waits for it. */
  private saving: Promise<boolean> | null = null;

  constructor(private readonly o: TravelHostOptions) {}

  /** What was saved before the last restart, read by the host. Until then the connection waits. */
  ready(saved: string | null): void {
    this.saved ??= saved;
  }

  /** There are other devices to share Mote with, and a connection. */
  get linked(): boolean {
    return this.traveler !== null;
  }

  get waiting(): readonly WaitingNote[] {
    return this.traveler?.waiting ?? [];
  }

  get unread(): readonly Note[] {
    return this.traveler?.unread ?? [];
  }

  get phase(): string {
    return this.traveler?.phase ?? 'off';
  }

  name(id: string): string {
    return this.devices.find((d) => d.id === id)?.name ?? 'other device';
  }

  /** From the shell, about once a second. */
  state(raw: unknown, now: number): void {
    const s = parseTravelState(raw);
    if (!s || this.saved === undefined) return;
    this.locked = s.locked;
    this.idleMs = s.idleMs;
    this.devices = s.devices;
    this.me = { id: s.me ?? '', name: s.name };
    if (s.news !== this.shares || s.reminders !== this.remindsAcross || s.memory !== this.sharesMemory) {
      this.shares = s.news;
      this.remindsAcross = s.reminders;
      this.sharesMemory = s.memory;
      this.traveler?.changed();
    }
    const key = s.on && s.devices.length ? [s.me, ...s.devices.map((d) => d.id).sort()].join() : '';
    if (key !== this.key) {
      this.key = key;
      if (this.traveler) this.dismissed = this.traveler.isDismissed;
      this.traveler = key ? this.start(s.me!, s.devices) : null;
    }
    if (this.shares && this.traveler) this.relay ??= this.startRelay(s.me!);
    else this.endRelay(now);
    // Off: the shell keeps what wasn't shown, and shows it here.
    this.reminders = this.remindsAcross && this.traveler ? (this.reminders ?? this.startReminders()) : null;
    this.memories = this.sharesMemory && this.traveler ? (this.memories ?? this.startMemories()) : null;
    this.tick(now);
  }

  tick(now: number): void {
    const t = this.traveler;
    if (!t) return;
    t.update(now);
    this.relay?.update(now);
    this.reminders?.update(now);
    this.memories?.update(now);
    const blocked = this.blocked();
    if (blocked !== this.wasBlocked) {
      this.wasBlocked = blocked;
      t.changed();
    }
  }

  message(from: unknown, raw: unknown, now: number): void {
    if (!this.traveler || typeof from !== 'string' || typeof raw !== 'string') return;
    let m: unknown;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    this.traveler.update(now);
    const known = this.devices.some((d) => d.id === from);
    const news = parseNewsMessage(m);
    const reminder = news ? null : parseReminderMessage(m);
    const memory = news || reminder ? null : parseMemoryMessage(m);
    if (news) known && this.relay?.receive(from, news, now);
    else if (reminder) known && this.reminders?.receive(from, reminder);
    else if (memory) known && this.memories?.receive(from, memory, now);
    else this.traveler.receive(from, m);
  }

  /** Reminders set here are due, and may be told elsewhere. The shell repeats this until they're done. */
  remindersDue(due: readonly DueReminder[], now: number): void {
    this.traveler?.update(now);
    this.reminders?.due(due, now);
  }

  /** Something happened in a program on this device: told where Mote is, if the devices share that. */
  event(e: ContextEvent, now: number): void {
    if (this.relay) this.relay.add(e, now);
    else this.o.news(e);
  }

  /** Mote is leaving with these untold. */
  untold(held: ReadonlyArray<HeldEvent & { machine?: Machine }>, now: number): void {
    for (const h of held) {
      if (this.relay) this.relay.add(h.event, now, h.machine?.id, h.age);
      else this.o.news(h.event, h.machine, h.age);
    }
  }

  /** The owner wants Mote here. An `arrive` event follows, at once if no other device has it. */
  summon(now: number): void {
    this.dismissed = false;
    this.traveler?.update(now);
    this.traveler?.summon();
  }

  dismiss(): void {
    this.dismissed = true;
    this.traveler?.dismiss();
  }

  used(): void {
    this.traveler?.used();
  }

  read(): void {
    this.traveler?.read();
  }

  cancelNote(id: string): void {
    this.traveler?.cancelNote(id);
  }

  /** Privacy stop: nothing more is said or heard until the shell opens the connection again. */
  stop(): void {
    this.traveler = null;
    this.relay = null;
    this.reminders = null;
    this.memories = null;
    this.key = '';
  }

  /** "Go to the laptop", "tell the laptop: …". Null: not about travelling. */
  request(text: string): { text: string; no: boolean } | null {
    const t = this.traveler;
    const ask = t && parseTravelRequest(text, placesFrom(this.devices));
    if (!t || !ask) return null;
    t.used();
    const name = this.name(ask.to);
    if (ask.kind === 'go') {
      const why = t.go(ask.to);
      return why ? { text: WHY[why](name), no: true } : { text: `Off to the ${name}.`, no: false };
    }
    const r = t.tell(ask.to, ask.text);
    if (!r.ok) return { text: WHY[r.error](name), no: true };
    return { text: r.going ? `Taking it to the ${name}.` : `${WHY[r.why!](name)} Mote will take it over when it can.`, no: false };
  }

  private machine(id: string): Machine {
    const here = id === this.me.id;
    return { id, here, name: here ? this.me.name : this.name(id) };
  }

  private startRelay(id: string): NewsRelay {
    return new NewsRelay({
      id,
      newId: () => this.o.newId(),
      send: (to, m) => this.o.send(to, JSON.stringify(m)),
      here: () => this.traveler?.phase === 'here',
      holder: () => this.traveler?.newsHolder() ?? null,
      elsewhere: () => (this.traveler?.elsewhere('news').length ?? 0) > 0,
      seekOwner: () => this.traveler?.seekOwner('news') ?? false,
      show: ({ device, age, ...e }) => this.o.news(e, this.machine(device), age),
    });
  }

  private startMemories(): MemoryRelay {
    return new MemoryRelay({
      newId: () => this.o.newId(),
      send: (to, m) => this.o.send(to, JSON.stringify(m)),
      sharing: () => this.traveler?.sharingMemory() ?? [],
      state: () => this.o.memory?.state() ?? null,
      merge: (state) => this.o.memory?.merge(state) ?? false,
    });
  }

  private startReminders(): ReminderRelay {
    return new ReminderRelay({
      newId: () => this.o.newId(),
      send: (to, m) => this.o.send(to, JSON.stringify(m)),
      place: () => {
        const p = this.traveler?.phase;
        return p === 'here' || p === 'away' ? p : 'moving';
      },
      locked: () => this.locked || (this.traveler?.phase === 'here' && (this.o.unseen?.() ?? false)),
      attended: () => this.traveler?.attended ?? false,
      holder: () => this.traveler?.reminderHolder() ?? null,
      seekOwner: () => this.traveler?.seekOwner('reminders') ?? false,
      comeOut: () => this.o.comeOut?.(),
      show: (due, from) => this.o.remind?.(due, from === null ? null : this.name(from)),
      done: (ids) => this.o.reminded?.(ids),
    });
  }

  /** The setting is off, or the connection is gone: what was waiting is told here. */
  private endRelay(now: number): void {
    const held = this.relay?.drain(now) ?? [];
    this.relay = null;
    for (const { device, age, ...e } of held) this.o.news(e, this.machine(device), age);
  }

  private save(state: string): void {
    this.saved = state;
    const before = this.saving ?? Promise.resolve(true);
    // In order, so an older state never lands on top of a newer one.
    const mine: Promise<boolean> = before.then(() => this.o.save(state)).then(() => true, () => false);
    this.saving = mine;
    void mine.then((ok) => {
      this.saveFailed = !ok;
      if (this.saving === mine) this.saving = null;
    });
  }

  private send(to: string, m: TravelMessage): void {
    // An arrival isn't confirmed until it's safe on disk: unconfirmed, the other device keeps the message
    // and tries again. (A hello confirms the last arrival too.)
    const say = (safe: boolean) => {
      if (safe) this.o.send(to, JSON.stringify(m));
      else if (m.t === 'hello') this.o.send(to, JSON.stringify({ ...m, arrived: null }));
      else if (m.t !== 'arrived') this.o.send(to, JSON.stringify(m));
    };
    if (this.saving) void this.saving.then(say);
    else say(!this.saveFailed);
  }

  private blocked(): Block | null {
    return this.locked ? 'locked' : this.o.blocked();
  }

  private start(me: string, devices: Device[]): Traveler {
    return new Traveler({
      id: me,
      peers: devices.map((d) => d.id),
      send: (to, m) => this.send(to, m),
      newId: () => this.o.newId(),
      leaveMs: this.o.leaveMs,
      blocked: () => this.blocked(),
      busy: () => this.o.busy(),
      on: (e) => this.o.on(e),
      idle: () => this.idleMs,
      news: () => this.shares,
      reminders: () => this.remindsAcross,
      memory: () => this.sharesMemory,
      tied: () => this.o.tied?.() ?? false,
      ...(this.o.quick ? { own: QUICK } : {}),
      restore: this.saved,
      saved: (s) => this.save(s),
      here: this.o.here(),
      dismissed: this.dismissed,
      helloMs: HELLO_MS,
    });
  }
}
