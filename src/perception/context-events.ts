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
  private readonly held = new Map<string, { event: ContextEvent; at: number }>();
  private lastAt = -Infinity;

  /** `now` is wall-clock time. */
  add(e: ContextEvent, now: number): void {
    if (e.type === 'started') {
      this.held.delete(e.session); // you're back at it: old news
      this.starts.delete(e.session);
      this.starts.set(e.session, now);
      if (this.starts.size > MAX_SESSIONS) this.starts.delete(this.starts.keys().next().value!);
      return;
    }
    if (e.type === 'completed') {
      const began = this.starts.get(e.session);
      this.starts.delete(e.session);
      if (began !== undefined && now - began < WORTH_SAYING_MS) {
        this.held.delete(e.session); // it asked, you answered, it's done
        return;
      }
    }
    this.held.set(e.session, { event: e, at: now });
    if (this.held.size > MAX_SESSIONS) this.held.delete(this.held.keys().next().value!);
    this.lastAt = now;
  }

  /** Everything held, as one notice; null while there is nothing or more may be coming. */
  take(now: number): Notice | null {
    if (!this.held.size || now - this.lastAt < GATHER_MS) return null;
    const fresh = [...this.held.values()].filter(({ event, at }) => now - at <= HOLD_MS[event.type as keyof typeof HOLD_MS]).map((h) => h.event);
    this.held.clear();
    return fresh.length ? notice(fresh) : null;
  }

  clear(): void {
    this.held.clear();
    this.starts.clear();
  }
}

function places(events: ContextEvent[]): string {
  const names = [...new Set(events.map((e) => e.project).filter(Boolean))];
  if (!names.length) return '';
  return ` in ${names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(names.length === 2 ? ' and ' : ', ')}`;
}

function notice(all: ContextEvent[]): Notice {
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
  return { caption, symbol, message: lines.join(' ') };
}
