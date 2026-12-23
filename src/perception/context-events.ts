/**
 * Events from other programs (COMPANIONSHIP.md items 41–44, docs/CHANNEL.md). Checked, merged and held
 * here until there is a good moment. An event only ever becomes a sign; it never authorizes anything.
 */
export const CONTEXT_EVENT_TYPES = ['started', 'completed', 'failed', 'attention', 'approval'] as const;
export type ContextEventType = (typeof CONTEXT_EVENT_TYPES)[number];
export interface ContextEvent {
  source: 'claude-code';
  type: ContextEventType;
  session: string;
  /** The project folder's name; may be empty. */
  project: string;
}

/** The device it happened on, when several share their news. */
export interface Machine {
  id: string;
  name: string;
  /** The one it is being shown on. */
  here: boolean;
}
export interface HeldEvent {
  event: ContextEvent;
  /** How long ago it happened, ms. */
  age: number;
}

/** Untrusted input: known sources, types and fields only. */
export function parseContextEvent(raw: unknown): ContextEvent | null {
  const e = raw as Record<string, unknown> | null;
  if (typeof e !== 'object' || e === null || e.source !== 'claude-code') return null;
  if (!(CONTEXT_EVENT_TYPES as readonly unknown[]).includes(e.type)) return null;
  if (typeof e.session !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(e.session)) return null;
  const project = typeof e.project === 'string' ? e.project.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 40) : '';
  return { source: 'claude-code', type: e.type as ContextEventType, session: e.session, project };
}

export interface Notice {
  /** Sign text (see SIGN_TEXT). */
  caption: string;
  message: string;
  symbol: 'check' | 'exclamation' | 'warning';
  /** A second sign: which other device it happened on. */
  detail?: string;
}

/** A turn shorter than this isn't announced: you were probably watching it. */
export const WORTH_SAYING_MS = 60_000;
/** Wait this long after the last event, so several at once become one. */
export const GATHER_MS = 1500;
const HOLD_MS: Record<Exclude<ContextEventType, 'started'>, number> = { completed: 60 * 60_000, failed: 60 * 60_000, attention: 15 * 60_000, approval: 15 * 60_000 };
const MAX_SESSIONS = 50;

export class ContextInbox {
  private readonly starts = new Map<string, number>();
  /** The latest news per session: a newer one replaces it. */
  private readonly held = new Map<string, { event: ContextEvent; at: number; machine?: Machine }>();
  private lastAt = -Infinity;

  /** `now` is wall-clock time; `age`, how long ago it happened. False: nothing to tell. */
  add(e: ContextEvent, now: number, age = 0, machine?: Machine): boolean {
    if (e.type === 'started') {
      this.held.delete(e.session); // you're back at it: old news
      this.starts.delete(e.session);
      this.starts.set(e.session, now);
      if (this.starts.size > MAX_SESSIONS) this.starts.delete(this.starts.keys().next().value!);
      return false;
    }
    if (e.type === 'completed') {
      const began = this.starts.get(e.session);
      this.starts.delete(e.session);
      if (began !== undefined && now - began < WORTH_SAYING_MS) {
        this.held.delete(e.session); // it asked, you answered, it's done
        return false;
      }
    }
    this.held.set(e.session, { event: e, at: now - age, ...(machine ? { machine } : {}) });
    if (this.held.size > MAX_SESSIONS) this.held.delete(this.held.keys().next().value!);
    this.lastAt = now;
    return true;
  }

  /** Everything held, as one notice; null while there is nothing or more may be coming. */
  take(now: number): Notice | null {
    if (!this.held.size || now - this.lastAt < GATHER_MS) return null;
    const fresh = this.fresh(now);
    this.held.clear();
    return fresh.length ? notice(fresh.map((h) => ({ ...h.event, machine: h.machine }))) : null;
  }

  /** What `take` would tell now, still held; null while there is nothing or more may be coming. */
  ready(now: number): HeldEvent[] | null {
    const fresh = now - this.lastAt < GATHER_MS ? [] : this.fresh(now);
    return fresh.length ? fresh : null;
  }

  /** Everything held that is still news. */
  fresh(now: number): Array<HeldEvent & { machine?: Machine }> {
    return [...this.held.values()]
      .filter(({ event, at }) => now - at <= HOLD_MS[event.type as keyof typeof HOLD_MS])
      .map(({ event, at, machine }) => ({ event, age: Math.max(0, now - at), ...(machine ? { machine } : {}) }));
  }

  /** Let go of what's held (it was passed on), but remember when sessions began. */
  clearHeld(): void {
    this.held.clear();
  }

  clear(): void {
    this.held.clear();
    this.starts.clear();
  }
}

type Placed = ContextEvent & { machine?: Machine | undefined };

/** " in SWARM", or " in SWARM on the Mac and in blog on the Linux laptop" when devices share their news. */
function places(events: Placed[]): string {
  const machines = [...new Set(events.map((e) => e.machine?.name ?? ''))];
  return machines
    .map((m) => {
      const names = [...new Set(events.filter((e) => (e.machine?.name ?? '') === m).map((e) => e.project).filter(Boolean))];
      const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(names.length === 2 ? ' and ' : ', ');
      return `${list ? ` in ${list}` : ''}${m ? ` on the ${m}` : ''}`;
    })
    .join(' and');
}

/** A device's name as a sign: capitals, 12 characters at most, whole words where they fit. */
export function signName(name: string): string | undefined {
  const words = name.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ');
  // The end says the most: "Nick's old MacBook Pro" → "MACBOOK PRO".
  let out = '';
  for (const w of words.reverse()) {
    const longer = out ? `${w} ${out}` : w;
    if (longer.length > 12) break;
    out = longer;
  }
  return out || words[0]!.slice(0, 12) || undefined;
}

function notice(all: Placed[]): Notice {
  const waiting = all.filter((e) => e.type === 'approval' || e.type === 'attention');
  const failed = all.filter((e) => e.type === 'failed');
  const done = all.filter((e) => e.type === 'completed');
  const times = (n: number) => (n > 1 ? ` (${n} sessions)` : '');
  const lines = [
    waiting.length ? `Claude Code ${waiting.every((e) => e.type === 'approval') ? 'is asking for permission' : 'needs you'}${places(waiting)}${times(waiting.length)}.` : '',
    failed.length ? `Claude Code stopped with a problem${places(failed)}${times(failed.length)}.` : '',
    done.length ? `Claude Code is done${places(done)}${times(done.length)}.` : '',
  ].filter(Boolean);
  // What needs you first; the text has the rest.
  const [caption, symbol] = waiting.length ? (['YOUR TURN', 'exclamation'] as const) : failed.length ? (['STUCK', 'warning'] as const) : ([done.length > 1 ? `${done.length} DONE` : 'DONE!', 'check'] as const);
  // One other device behind the sign: a second sign names it, so it isn't taken for this one.
  const behind = (waiting.length ? waiting : failed.length ? failed : done).map((e) => e.machine);
  const from = behind[0];
  const detail = from && !from.here && behind.every((m) => m?.id === from.id) ? signName(from.name) : undefined;
  return { caption, symbol, message: lines.join(' '), ...(detail ? { detail } : {}) };
}
