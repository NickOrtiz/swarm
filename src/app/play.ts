import type { InputEvent, RequestResult, RuntimeSnapshot } from '../core';
import type { MoteBody, KeyValueStore } from '../characters/mote';
import { GestureRecognizer, type Gesture } from '../play/gestures';
import { CatchGame } from '../play/catch';
import { formatSpan, Timer, type TimerKind, type TimerState } from '../play/timer';

/** A raw pointer sample from the host (normalized surface coordinates, ms timestamps). */
export interface SurfacePointer {
  kind: 'move' | 'down' | 'up' | 'leave';
  t: number;
  x: number;
  y: number;
}

export interface PlayHost {
  dispatch(e: InputEvent): void;
  snapshot(): RuntimeSnapshot;
  body(): MoteBody;
  /** Present a short local result (a ritual request), e.g. "DONE!" when a focus session ends. */
  present(result: RequestResult): void;
  /** Note something in the conversation log (plain text). */
  note(text: string): void;
  /** True while a scenario replays (live play is off then). */
  replaying(): boolean;
  storage: KeyValueStore;
  /** Wall clock, epoch ms (timers keep time while the tab is hidden). */
  now(): number;
  seed(): number;
}

/**
 * Play and utilities for the Habitat: touch gestures on Mote's body, the focus
 * timer and catch. Owns the continuous parts (drag positions, the ball, timer
 * progress) and turns them into semantic events for the runtime.
 */
export class Play {
  readonly timer: Timer;
  private readonly gestures = new GestureRecognizer();
  private game: CatchGame | null = null;
  private gameInput = { pressed: false, released: false, pointer: null as { x: number; y: number } | null, samples: [] as Array<{ t: number; x: number; y: number }> };
  private lastMoveSent = 0;
  private holding = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly host: PlayHost) {
    this.timer = new Timer(host.storage, () => host.now());
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  // ── pointer ─────────────────────────────────────────────────────────────

  pointer(p: SurfacePointer): void {
    if (this.host.replaying()) return;
    const body = this.host.body();
    if (p.kind === 'leave') {
      this.host.dispatch({ type: 'pointer.leave' });
      this.apply(this.gestures.leave(p.t), p);
      this.gameInput.pointer = null;
      return;
    }
    if (p.kind === 'move' && p.t - this.lastMoveSent >= 33) {
      this.lastMoveSent = p.t;
      this.host.dispatch({ type: 'pointer.move', x: p.x, y: p.y });
    }
    const u = body.viewUnits;
    const units = { x: (p.x - 0.5) * u.w, y: (p.y - 0.5) * u.h };
    if (this.game) {
      this.gameInput.pointer = units;
      this.gameInput.samples.push({ t: p.t, ...units });
      this.gameInput.samples = this.gameInput.samples.filter((s) => p.t - s.t <= 100);
      if (p.kind === 'down') this.gameInput.pressed = true;
      if (p.kind === 'up') this.gameInput.released = true;
      return;
    }
    const down = p.kind === 'down' || (p.kind === 'move' && this.pressed) || false;
    if (p.kind === 'down') this.pressed = true;
    if (p.kind === 'up') this.pressed = false;
    const gestures = this.gestures.push({ t: p.t, x: units.x, y: units.y, down: p.kind === 'up' ? false : down, onBody: body.hitTest(p) });
    this.apply(gestures, p);
    if (this.holding) body.setTravel({ x: p.x, y: p.y, mode: 'held' });
  }

  private pressed = false;

  private apply(gestures: Gesture[], p: SurfacePointer): void {
    const body = this.host.body();
    for (const g of gestures) {
      if (g.type === 'tap') {
        this.host.dispatch({ type: 'interaction.poke', x: p.x, y: p.y });
        continue;
      }
      if (g.type === 'start') {
        this.host.dispatch({ type: 'touch.start', touch: g.touch });
        const cur = this.host.snapshot().current;
        this.holding = g.touch === 'hold' && cur?.kind === 'touch' && cur.variant === 'hold';
        continue;
      }
      // end
      const wasHolding = this.holding && g.touch === 'hold';
      this.holding = false;
      const u = body.viewUnits;
      const fling = g.velocity ? { vx: clamp(g.velocity.x / u.w, 20), vy: clamp(g.velocity.y / u.h, 20) } : undefined;
      this.host.dispatch({ type: 'touch.end', touch: g.touch, ...(fling && wasHolding ? { fling } : {}) });
      if (wasHolding) {
        if (fling) body.fling({ x: fling.vx, y: fling.vy });
        else body.setTravel(null);
      }
    }
  }

  /** A touch performed from a typed request (keyboard and screen-reader parity with the pointer). */
  private scripted: { touch: 'pet' | 'tickle' | 'squish'; endAt: number } | null = null;

  scriptedTouch(kind: 'pet' | 'tickle' | 'squish' | 'throw'): void {
    if (this.host.replaying() || this.game) return;
    const body = this.host.body();
    if (kind === 'throw') {
      this.host.dispatch({ type: 'touch.start', touch: 'hold' });
      if (this.host.snapshot().current?.variant !== 'hold') return;
      const side = this.host.snapshot().now % 2 < 1 ? 1 : -1;
      const fling = { vx: 0.9 * side, vy: -1.6 };
      this.host.dispatch({ type: 'touch.end', touch: 'hold', fling });
      body.fling({ x: fling.vx, y: fling.vy });
      return;
    }
    this.host.dispatch({ type: 'touch.start', touch: kind });
    if (this.host.snapshot().current?.variant !== kind) return;
    this.scripted = { touch: kind, endAt: this.host.snapshot().now + (kind === 'pet' ? 3000 : kind === 'tickle' ? 1800 : 900) };
  }

  // ── focus sessions and timers ───────────────────────────────────────────

  /** Start a focus session or a plain timer. Returns an error message, or null. */
  startTimer(kind: TimerKind, ms: number, label: string | null = null): string | null {
    if (this.host.replaying()) return 'Stop the scenario first.';
    const s = this.host.snapshot();
    if (s.state === 'stopped') return 'Paused for privacy. Resume first.';
    if (kind === 'focus' && this.game) this.stopGame(false);
    const t = this.timer.start(kind, ms, label);
    if (kind === 'focus') {
      this.host.dispatch({ type: 'focus.start', durationMs: t.totalMs });
      if (this.host.snapshot().focusMs === null) {
        this.timer.stop();
        return 'Mote is busy with something important (a warning). Dismiss it first.';
      }
    } else if (s.focusMs !== null) this.host.dispatch({ type: 'focus.end', completed: false });
    this.changed();
    return null;
  }

  /** Stop whatever timer is running. Returns what was stopped. */
  stopTimer(): TimerState | null {
    const t = this.timer.stop();
    if (t?.kind === 'focus' && this.host.snapshot().focusMs !== null) this.host.dispatch({ type: 'focus.end', completed: false });
    this.changed();
    return t;
  }

  /** Bring a timer that survived a reload back to life. */
  restore(): void {
    const t = this.timer.current;
    if (t?.kind === 'focus' && this.host.snapshot().focusMs === null) this.host.dispatch({ type: 'focus.start', durationMs: t.totalMs });
  }

  /** Check the wall clock: called every frame, and by the host every second while the tab is hidden. */
  pollTimer(): void {
    const done = this.timer.poll();
    if (!done) return;
    if (done.kind === 'focus' && this.host.snapshot().focusMs !== null) this.host.dispatch({ type: 'focus.end', completed: true });
    const span = formatSpan(done.totalMs);
    if (done.kind === 'focus') {
      this.host.present({ tone: 'answer', caption: 'DONE!', message: `Focus session done: ${span}. Nice work. Stretch, drink some water — or say “break 5 minutes”.`, source: 'scripted' });
    } else if (done.label === 'break') {
      this.host.present({ tone: 'answer', caption: 'BREAK OVER', message: `Your ${span} break is over. Ready to focus again? Say “focus”.`, source: 'scripted' });
    } else {
      this.host.present({ tone: 'answer', caption: 'TIME!', message: `Your ${span} timer is done.`, source: 'scripted' });
    }
    this.changed();
  }

  // ── catch ───────────────────────────────────────────────────────────────

  get gameRunning(): boolean {
    return this.game !== null;
  }

  get gameState() {
    return this.game?.state ?? null;
  }

  startGame(): string | null {
    if (this.host.replaying()) return 'Stop the scenario first.';
    const s = this.host.snapshot();
    if (s.state === 'stopped') return 'Paused for privacy. Resume first.';
    if (s.focusMs !== null) return 'A focus session is running. Stop it first (or finish it — then we play!).';
    if (this.game) return null;
    if (s.state === 'dormant') this.host.dispatch({ type: 'command.wake' });
    this.host.dispatch({ type: 'game.start', game: 'catch' });
    if (!this.host.snapshot().game) return 'Mote is busy with something important. Try again in a moment.';
    this.release();
    this.game = new CatchGame(this.host.body().viewUnits, this.host.seed());
    this.gameInput = { pressed: false, released: false, pointer: null, samples: [] };
    this.changed();
    return null;
  }

  stopGame(announce = true): void {
    const g = this.game;
    if (!g) return;
    this.game = null;
    const body = this.host.body();
    body.setBall(null);
    body.setTravel(null);
    if (this.host.snapshot().game) this.host.dispatch({ type: 'game.end', best: g.state.best });
    if (announce) this.host.note(`Catch is over. ${g.state.catches} catch${g.state.catches === 1 ? '' : 'es'}, best streak ${g.state.best}.`);
    this.changed();
  }

  /** Per frame (animation time). */
  tick(dtMs: number): void {
    this.pollTimer();
    if (this.scripted && this.host.snapshot().now >= this.scripted.endAt) {
      const touch = this.scripted.touch;
      this.scripted = null;
      const cur = this.host.snapshot().current;
      if (cur?.kind === 'touch' && cur.variant === touch) this.host.dispatch({ type: 'touch.end', touch });
    }
    const body = this.host.body();
    const t = this.timer.current;
    if (t?.kind === 'focus') body.setTimerProgress(this.timer.progress());
    if (!this.game) return;
    if (!this.host.snapshot().game) {
      // The runtime ended it (privacy stop or sleep).
      this.game = null;
      body.setBall(null);
      body.setTravel(null);
      this.changed();
      return;
    }
    const inp = this.gameInput;
    const s = inp.samples;
    const v = s.length >= 2 && s.at(-1)!.t > s[0]!.t ? { x: ((s.at(-1)!.x - s[0]!.x) * 1000) / (s.at(-1)!.t - s[0]!.t), y: ((s.at(-1)!.y - s[0]!.y) * 1000) / (s.at(-1)!.t - s[0]!.t) } : { x: 0, y: 0 };
    const moments = this.game.step(Math.min(dtMs, 100) / 1000, { pointer: inp.pointer, pressed: inp.pressed, released: inp.released, pointerVelocity: v });
    inp.pressed = false;
    inp.released = false;
    for (const m of moments) {
      if (m === 'end') {
        this.stopGame();
        return;
      }
      this.host.dispatch({ type: 'game.moment', moment: m, streak: this.game.state.streak });
    }
    const st = this.game.state;
    const u = body.viewUnits;
    const toSurface = (q: { x: number; y: number }) => ({ x: q.x / u.w + 0.5, y: q.y / u.h + 0.5 });
    body.setTravel({ ...toSurface(st.character), mode: 'run' });
    body.setBall(st.phase === 'carried' ? 'carried' : toSurface(st.ball));
    body.setFocus(toSurface(st.ball));
    if (moments.length) this.changed();
  }

  /** Privacy stop or sleep: drop everything continuous. The runtime already ended focus and games. */
  reset(reason: string): void {
    this.holding = false;
    this.pressed = false;
    this.gestures.leave(Number.MAX_SAFE_INTEGER);
    const body = this.host.body();
    body.setTravel(null);
    body.setBall(null);
    this.game = null;
    const t = this.timer.current;
    if (t?.kind === 'focus') {
      this.timer.stop();
      this.host.note(`Focus session stopped (${reason}).`);
    }
    this.changed();
  }

  private release(): void {
    this.holding = false;
    this.host.body().setTravel(null);
  }

  private changed(): void {
    this.listeners.forEach((l) => l());
  }
}

const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
