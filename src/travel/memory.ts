/**
 * What the character remembers, kept the same on the owner's devices (docs/TRAVEL.md, "What it remembers").
 * Each device sends all of it when it changes; the other merges it with its own and confirms. What it says
 * is none of this module's business: a text, and a way to merge one in. Merging must give the same result in
 * any order and however often, so lost or repeated messages do no harm.
 */
export type MemoryMessage = { v: 1; t: 'memory'; id: string; state: string } | { v: 1; t: 'kept'; id: string };

export const MAX_MEMORY_CHARS = 12_000;
/** Changes are sent together, at most this often. */
export const MEMORY_EVERY_MS = 5000;
/** Not confirmed: send again after this long. */
export const MEMORY_AGAIN_MS = 15_000;
const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);

export function parseMemoryMessage(raw: unknown): MemoryMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.v !== 1 || !isId(m.id)) return null;
  if (m.t === 'kept') return { v: 1, t: 'kept', id: m.id };
  return m.t === 'memory' && typeof m.state === 'string' && m.state.length <= MAX_MEMORY_CHARS ? { v: 1, t: 'memory', id: m.id, state: m.state } : null;
}

export interface MemoryRelayOptions {
  newId(): string;
  send(to: string, message: MemoryMessage): void;
  /** Devices in touch that share this. */
  sharing(): string[];
  /** All of it now; null while it isn't loaded. */
  state(): string | null;
  /** Take in another device's. False: unreadable. */
  merge(state: string): boolean;
}

export class MemoryRelay {
  /** The last thing sent to each device, or known to be there. */
  private readonly sent = new Map<string, { id: string; state: string; at: number; kept: boolean }>();

  constructor(private readonly o: MemoryRelayOptions) {}

  /** Call often. */
  update(now: number): void {
    const to = this.o.sharing();
    if (!to.length) return;
    const state = this.o.state();
    if (state === null || state.length > MAX_MEMORY_CHARS) return;
    for (const id of to) {
      const last = this.sent.get(id);
      if (last && (last.state === state ? last.kept || now - last.at < MEMORY_AGAIN_MS : now - last.at < MEMORY_EVERY_MS)) continue;
      const m = { id: this.o.newId(), state, at: now, kept: false };
      this.sent.set(id, m);
      this.o.send(id, { v: 1, t: 'memory', id: m.id, state });
    }
  }

  /** From a paired device (already checked by `parseMemoryMessage`). */
  receive(from: string, m: MemoryMessage, now: number): void {
    const last = this.sent.get(from);
    if (m.t === 'kept') {
      if (last?.id === m.id) last.kept = true;
      return;
    }
    if (this.o.state() === null || !this.o.merge(m.state)) return; // not loaded yet: it's sent again
    this.o.send(from, { v: 1, t: 'kept', id: m.id });
    // Nothing to add to what it has: no need to send it back.
    if (this.o.state() === m.state) this.sent.set(from, { id: m.id, state: m.state, at: now, kept: true });
  }
}
