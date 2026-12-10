/**
 * Focus sessions and plain timers, on the wall clock (not the animation clock),
 * so they keep time while the tab is hidden or the simulation is paused.
 * Host- and character-independent; storage is injected.
 */
export type TimerKind = 'focus' | 'timer';

export interface TimerState {
  kind: TimerKind;
  /** Optional plain-text label, e.g. "break". */
  label: string | null;
  startedAt: number;
  endsAt: number;
  totalMs: number;
}

export interface TimerStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const TIMER_MIN_MS = 60_000;
export const TIMER_MAX_MS = 3 * 3600_000;
const KEY = 'swarm.timer.v1';

export class Timer {
  private state: TimerState | null;

  constructor(
    private readonly store: TimerStore,
    private readonly now: () => number,
  ) {
    this.state = this.load();
  }

  get current(): TimerState | null {
    return this.state;
  }

  start(kind: TimerKind, ms: number, label: string | null = null): TimerState {
    const totalMs = Math.round(Math.min(TIMER_MAX_MS, Math.max(TIMER_MIN_MS, ms)));
    const t = this.now();
    this.state = { kind, label: label ? label.replace(/[^a-z ]/gi, '').slice(0, 20) || null : null, startedAt: t, endsAt: t + totalMs, totalMs };
    this.save();
    return this.state;
  }

  stop(): TimerState | null {
    const was = this.state;
    this.state = null;
    this.save();
    return was;
  }

  remainingMs(): number {
    return this.state ? Math.max(0, this.state.endsAt - this.now()) : 0;
  }

  /** 0 at the start, 1 when time is up. */
  progress(): number {
    const s = this.state;
    if (!s) return 0;
    return Math.min(1, Math.max(0, (this.now() - s.startedAt) / s.totalMs));
  }

  /** If time is up, end the timer and return it (once); otherwise null. */
  poll(): TimerState | null {
    if (!this.state || this.now() < this.state.endsAt) return null;
    return this.stop();
  }

  private save(): void {
    this.store.setItem(KEY, JSON.stringify(this.state));
  }

  private load(): TimerState | null {
    try {
      const raw = JSON.parse(this.store.getItem(KEY) ?? 'null') as Partial<TimerState> | null;
      if (!raw || (raw.kind !== 'focus' && raw.kind !== 'timer')) return null;
      const { startedAt, endsAt, totalMs } = raw;
      if (![startedAt, endsAt, totalMs].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
      if (totalMs! < TIMER_MIN_MS || totalMs! > TIMER_MAX_MS || endsAt! - startedAt! !== totalMs) return null;
      const label = typeof raw.label === 'string' ? raw.label.replace(/[^a-z ]/gi, '').slice(0, 20) || null : null;
      return { kind: raw.kind, label, startedAt: startedAt!, endsAt: endsAt!, totalMs: totalMs! };
    } catch {
      return null;
    }
  }
}

/** "12:05" or "1:02:05". */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** "25 minutes", "1 hour 30 minutes", "less than a minute". */
export function formatSpan(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return 'less than a minute';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return [h ? part(h, 'hour') : '', m ? part(m, 'minute') : ''].filter(Boolean).join(' ');
}
