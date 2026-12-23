import { ContextInbox, parseContextEvent, type ContextEvent } from '../perception/context-events';

/**
 * News from other programs (Claude Code), told once, on whichever device the character is
 * (docs/TRAVEL.md, "Claude Code updates"). Each device collects its own; when the character is on another
 * device, the news goes there and is kept until that device says it has it. Pure logic, like `Traveler`.
 */
export interface NewsItem extends ContextEvent {
  /** The device it happened on. */
  device: string;
  /** How long ago, ms. */
  age: number;
}

export type NewsMessage = { v: 1; t: 'news'; id: string; items: NewsItem[] } | { v: 1; t: 'heard'; id: string };

const MAX_ITEMS = 10;
const MAX_AGE = 60 * 60_000;
/** Not heard after this long: send it again. */
export const AGAIN_MS = 4000;
const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);

export function parseNewsMessage(raw: unknown): NewsMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== 1 || !isId(m.id)) return null;
  if (m.t === 'heard') return { v: 1, t: 'heard', id: m.id };
  if (m.t !== 'news' || !Array.isArray(m.items) || !m.items.length || m.items.length > MAX_ITEMS) return null;
  const items: NewsItem[] = [];
  for (const x of m.items as unknown[]) {
    const e = parseContextEvent(x);
    const { device, age } = (x ?? {}) as Record<string, unknown>;
    if (!e || !isId(device) || typeof age !== 'number' || !(age >= 0 && age <= MAX_AGE)) return null;
    items.push({ ...e, device, age });
  }
  return { v: 1, t: 'news', id: m.id, items };
}

export interface NewsRelayOptions {
  id: string;
  newId(): string;
  send(to: string, message: NewsMessage): void;
  /** The character is on this screen, and not on its way anywhere. */
  here(): boolean;
  /** The device that has the character, if it takes news and is in touch. */
  holder(): string | null;
  /** The owner has stepped away from here, and is somewhere the character could go by itself. */
  elsewhere(): boolean;
  /** Go to the owner now. False: it can't. */
  seekOwner(): boolean;
  /** Show it here. */
  show(item: NewsItem): void;
}

export class NewsRelay {
  private readonly inbox = new ContextInbox();
  /** Which device each session's events come from. */
  private readonly devices = new Map<string, string>();
  private sent: { id: string; to: string; items: NewsItem[]; since: number; at: number } | null = null;
  private readonly got = new Set<string>();
  /** Already set off for this, and it came to nothing. */
  private triedFor = '';

  constructor(private readonly o: NewsRelayOptions) {}

  /** Something happened here, or came back from this screen unshown (then with its device and age). */
  add(e: ContextEvent, now: number, device = this.o.id, age = 0): void {
    this.devices.delete(e.session);
    this.devices.set(e.session, device);
    if (this.devices.size > 100) this.devices.delete(this.devices.keys().next().value!);
    const worthSaying = this.inbox.add(e, now, age);
    if (worthSaying) return;
    // You're back at it, or it was quick: whoever holds older news of it can drop that. Fine if this is lost.
    if (this.sent) this.sent.items = this.sent.items.filter((i) => i.session !== e.session);
    const over: NewsItem = { ...e, type: 'started', device, age: 0 };
    const to = this.o.holder();
    if (this.o.here()) this.o.show(over);
    else if (to && device === this.o.id) this.o.send(to, { v: 1, t: 'news', id: this.o.newId(), items: [over] });
  }

  /** Call often. */
  update(now: number): void {
    const sent = this.sent;
    if (sent) {
      if (!sent.items.length) this.sent = null;
      else if (this.o.holder() === sent.to) {
        if (now - sent.at >= AGAIN_MS) this.post(now);
        return;
      } else {
        // It moved, or can't be reached: take the news back and start over.
        this.sent = null;
        const newer = new Set(this.inbox.fresh(now).map((h) => h.event.session));
        for (const i of sent.items) if (!newer.has(i.session)) this.add(i, now, i.device, Math.min(MAX_AGE, i.age + now - sent.since));
      }
    }
    const here = this.o.here();
    const to = here ? null : this.o.holder();
    if (!here && !to) return; // nowhere to show it: it keeps
    const ready = this.inbox.ready(now);
    if (!ready) return;
    if (here && this.o.elsewhere()) {
      // Nobody is looking at this screen. What needs the owner goes to them now; the rest waits to go along,
      // or for them to come back.
      const urgent = ready.filter((r) => r.event.type === 'approval' || r.event.type === 'attention').map((r) => `${r.event.session}@${now - r.age}`).join();
      if (urgent && urgent !== this.triedFor && this.o.seekOwner()) this.triedFor = urgent;
      return;
    }
    this.inbox.clearHeld();
    const items = ready.map(({ event, age }) => ({ ...event, device: this.devices.get(event.session) ?? this.o.id, age: Math.min(MAX_AGE, age) }));
    if (here) return items.forEach((i) => this.o.show(i));
    this.sent = { id: this.o.newId(), to: to!, items: items.slice(0, MAX_ITEMS), since: now, at: now };
    for (const i of items.slice(MAX_ITEMS)) this.add(i, now, i.device, i.age);
    this.post(now);
  }

  /** From a paired device (already checked by `parseNewsMessage`). */
  receive(from: string, m: NewsMessage, now: number): void {
    if (m.t === 'heard') {
      if (this.sent?.id === m.id && this.sent.to === from) this.sent = null;
      return;
    }
    if (!this.got.has(m.id)) {
      this.got.add(m.id);
      if (this.got.size > 200) this.got.delete(this.got.values().next().value!);
      for (const i of m.items) this.add(i, now, i.device, i.age);
    }
    this.o.send(from, { v: 1, t: 'heard', id: m.id });
  }

  /** Everything still held: sharing has ended. */
  drain(now: number): NewsItem[] {
    const back = this.sent?.items ?? [];
    this.sent = null;
    const held = this.inbox.fresh(now);
    this.inbox.clearHeld();
    return [...back, ...held.map(({ event, age }) => ({ ...event, device: this.devices.get(event.session) ?? this.o.id, age }))];
  }

  private post(now: number): void {
    const s = this.sent!;
    s.at = now;
    this.o.send(s.to, { v: 1, t: 'news', id: s.id, items: s.items.map((i) => ({ ...i, age: Math.min(MAX_AGE, i.age + now - s.since) })) });
  }
}
