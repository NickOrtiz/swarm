import type { Rng } from '../core/rng';
import { perches, type DesktopEnvironment, type Perch } from './environment';

/**
 * Perching on edges (M9.2, `COMPANIONSHIP.md` §G items 38–39): Mote hops from its lane onto the top
 * edge of something on screen, rides along when that thing moves, falls when its support goes away
 * or gets covered, and lands on whatever is below or falls back home.
 *
 * Environment types (item 38): the **surface** is the overlay; its **boundary** is the bottom of the
 * work area (where a fall ends); **occluders** are the rectangles (windows, though Mote never knows);
 * **anchors** are the perchable stretches of their top edges (`perches`). No physics engine: a hop is
 * an arc, a fall is constant gravity, landing is a line test (item 39).
 *
 * Pure and seeded, like `Roam`: no DOM, no clock of its own; the same inputs and seed replay the same
 * moves, so every case can be replayed from a numeric test layout. Positions are overlay pixels
 * (origin top-left, y down); `x, y` is the body's centre.
 */
export type PerchGoal = 'lane' | 'hop' | 'perched' | 'fall' | 'return';

export interface PerchConfig {
  /** Chance per second of hopping up onto an edge, while it may (on the lane, idle). */
  chancePerS: number;
  /** After coming back to the lane, wait this long before perching again. */
  cooldownMs: number;
  /** How long it sits on an edge before heading back (random within). */
  sitMs: [number, number];
  /** Hop: horizontal speed (px/s), extra height of the arc above the higher end (px), shortest hop (ms). */
  hopSpeed: number;
  hopLiftPx: number;
  minHopMs: number;
  /** Going home when called: faster. */
  recallSpeed: number;
  /** Falling (px/s²) and the fastest fall (px/s). */
  gravity: number;
  maxFallSpeed: number;
  /** Only edges at least this far below the lane, and this far above the bottom of the work area. */
  minDropPx: number;
  bottomMarginPx: number;
  /** Keep this far in from an edge's ends (in body radii). */
  endMarginRadii: number;
  /** Prefer edges near where it is: each `preferPx` of distance halves the chance of picking one. */
  preferPx: number;
}

export const DEFAULT_PERCH: PerchConfig = {
  chancePerS: 1 / 150,
  cooldownMs: 90_000,
  sitMs: [20_000, 60_000],
  hopSpeed: 900,
  hopLiftPx: 90,
  minHopMs: 650,
  recallSpeed: 1600,
  gravity: 2600,
  maxFallSpeed: 1800,
  minDropPx: 80,
  bottomMarginPx: 40,
  endMarginRadii: 1.2,
  preferPx: 500,
};

export interface PerchInput {
  dtMs: number;
  /** The desktop as plain rectangles, or null when the host has none (a browser tab). */
  env: DesktopEnvironment | null;
  /** May it perch: perching on, wandering allowed (idle, not quiet, motion allowed, summoned). */
  allowed: boolean;
  /** Called to it (asked, listening, focus…): back to the lane now. */
  recall: boolean;
  /** Handled or performing: no new moves, but it keeps riding what it sits on. */
  hold: boolean;
  /** Where it is on its lane when not perching (the roam's x) and the lane's height (px). */
  laneX: number;
  laneY: number;
  /** Body radius in px: it sits this far above an edge and keeps clear of the ends. */
  radiusPx: number;
}

export interface PerchOutput {
  x: number;
  y: number;
  goal: PerchGoal;
  /** The occluder it is on or heading to (opaque id), else null. */
  on: string | null;
  /** True while away from the lane: the host holds the roam where the body is. */
  away: boolean;
  /** One-off moments for the host (a sound, a look, full frame rate). */
  moment: 'hopped' | 'landed' | 'lost-support' | 'fell-home' | 'back' | null;
}

interface Arc {
  from: { x: number; y: number };
  /** Where it lands, relative to the target occluder's top-left (so it follows a moving target). */
  rel: { x: number; y: number } | null;
  /** Or an absolute spot (the lane). */
  abs: { x: number; y: number } | null;
  t: number;
  ms: number;
}

export class PerchControl {
  private goal: PerchGoal = 'lane';
  private x = Number.NaN;
  private y = Number.NaN;
  private vx = 0;
  private vy = 0;
  private now = 0;
  private on: string | null = null;
  /** Offset from the support's left edge while perched. */
  private relX = 0;
  private sitUntil = 0;
  private readyAt = 0;
  private arc: Arc | null = null;
  /** The highest a hop may go (the body's top stays on screen). */
  private minY = 0;

  constructor(
    private readonly rng: Rng,
    private readonly cfg: PerchConfig = DEFAULT_PERCH,
  ) {}

  get state(): { goal: PerchGoal; on: string | null } {
    return { goal: this.goal, on: this.on };
  }

  update(i: PerchInput): PerchOutput {
    const dt = Math.max(0, Math.min(i.dtMs, 100));
    this.now += dt;
    if (Number.isNaN(this.x)) {
      this.x = i.laneX;
      this.y = i.laneY;
      this.readyAt = this.now + this.cfg.cooldownMs / 3;
    }
    this.minY = i.radiusPx;
    let moment: PerchOutput['moment'] = null;
    const env = i.env && !i.env.context.fullscreen && !i.env.context.locked ? i.env : null;

    // Called, not allowed, or the desktop gone: back to the lane (a hurry when called).
    const leave = i.recall || (!i.allowed && !i.hold) || !env;
    if (leave && this.goal !== 'lane' && this.goal !== 'return') {
      this.startReturn(i, i.recall ? 'hurry' : 'calm');
    }

    switch (this.goal) {
      case 'lane':
        this.x = i.laneX;
        this.y = i.laneY;
        this.vx = this.vy = 0;
        if (env && i.allowed && !i.hold && !i.recall && this.now >= this.readyAt && this.rng.next() < this.cfg.chancePerS * (dt / 1000)) {
          const pick = this.pickPerch(env, i);
          if (pick) {
            this.on = pick.occluderId;
            const rect = env.occluders.find((o) => o.id === pick.occluderId)!.rect;
            this.arc = { from: { x: this.x, y: this.y }, rel: { x: pick.x - rect.x, y: -i.radiusPx }, abs: null, t: 0, ms: this.hopMs(this.x, pick.x, this.cfg.hopSpeed) };
            this.goal = 'hop';
            moment = 'hopped';
          } else {
            this.readyAt = this.now + this.cfg.cooldownMs / 3; // nothing to stand on: look again later
          }
        }
        break;
      case 'hop': {
        const target = this.arcTarget(env);
        if (!target) {
          // The edge it was jumping for vanished mid-air: fall from here.
          this.startFall();
          moment = 'lost-support';
          break;
        }
        if (this.stepArc(dt, target)) {
          this.goal = 'perched';
          const rect = this.support(env)!;
          this.relX = this.x - rect.x;
          this.sitUntil = this.now + this.rng.range(this.cfg.sitMs[0], this.cfg.sitMs[1]);
          moment = 'landed';
        }
        break;
      }
      case 'perched': {
        const rect = this.support(env);
        if (!rect || !this.edgeFree(env!, i)) {
          this.startFall();
          moment = 'lost-support';
          break;
        }
        // Ride along: keep the same spot on the edge (clamped if it got narrower).
        const m = i.radiusPx * 0.6;
        this.relX = Math.max(m, Math.min(rect.w - m, this.relX));
        this.x = rect.x + this.relX;
        this.y = rect.y - i.radiusPx;
        if (!i.hold && this.now >= this.sitUntil) this.startReturn(i, 'calm');
        break;
      }
      case 'fall': {
        this.vy = Math.min(this.cfg.maxFallSpeed, this.vy + this.cfg.gravity * (dt / 1000));
        const prevY = this.y;
        this.y += this.vy * (dt / 1000);
        this.x += this.vx * (dt / 1000);
        this.vx *= 0.98;
        const landing = env ? this.landingBetween(env, i, prevY, this.y) : null;
        if (landing) {
          this.on = landing.occluderId;
          this.y = landing.y - i.radiusPx;
          const rect = env!.occluders.find((o) => o.id === landing.occluderId)!.rect;
          this.relX = this.x - rect.x;
          this.goal = 'perched';
          this.vy = 0;
          this.sitUntil = this.now + this.rng.range(this.cfg.sitMs[0], this.cfg.sitMs[1]) / 2;
          moment = 'landed';
          break;
        }
        const floor = this.floorY(i) - i.radiusPx;
        if (this.y >= floor) {
          // The boundary: a soft landing at the bottom, then back to the lane (the safe fallback).
          this.y = floor;
          this.vy = 0;
          this.startReturn(i, 'calm');
          moment = 'fell-home';
        }
        break;
      }
      case 'return': {
        const target = { x: i.laneX, y: i.laneY };
        if (this.arc) this.arc.abs = target;
        if (this.stepArc(dt, target)) {
          this.goal = 'lane';
          this.on = null;
          this.arc = null;
          this.readyAt = this.now + this.cfg.cooldownMs;
          moment = 'back';
        }
        break;
      }
    }
    return { x: this.x, y: this.y, goal: this.goal, on: this.on, away: this.goal !== 'lane', moment };
  }

  // ── choosing ───────────────────────────────────────────────────────────────

  /** Edges it could sit on, with the spot it would land: nearest the current x, wide enough, in range. */
  private candidates(env: DesktopEnvironment, i: PerchInput): Array<{ occluderId: string; x: number; y: number; dist: number }> {
    const m = i.radiusPx * this.cfg.endMarginRadii;
    const floor = this.floorY(i);
    return perches(env, 2 * m + i.radiusPx)
      .filter((p) => p.y >= i.laneY + this.cfg.minDropPx && p.y <= floor - this.cfg.bottomMarginPx && p.y - 2 * i.radiusPx >= 0)
      .map((p) => {
        const x = Math.max(p.x0 + m, Math.min(p.x1 - m, this.x));
        return { occluderId: p.occluderId, x, y: p.y, dist: Math.hypot(x - this.x, p.y - this.y) };
      });
  }

  private pickPerch(env: DesktopEnvironment, i: PerchInput): { occluderId: string; x: number; y: number } | null {
    const c = this.candidates(env, i);
    if (!c.length) return null;
    const weights = c.map((p) => 0.5 ** (p.dist / this.cfg.preferPx));
    const total = weights.reduce((s, w) => s + w, 0);
    let r = this.rng.next() * total;
    for (let k = 0; k < c.length; k++) if ((r -= weights[k]!) < 0) return c[k]!;
    return c[c.length - 1]!;
  }

  // ── support ────────────────────────────────────────────────────────────────

  private support(env: DesktopEnvironment | null) {
    return env?.occluders.find((o) => o.id === this.on)?.rect ?? null;
  }

  /** Its spot on the edge is still visible: nothing in front covers it. */
  private edgeFree(env: DesktopEnvironment, i: PerchInput): boolean {
    return perches(env, 1).some((p) => p.occluderId === this.on && this.x >= p.x0 - i.radiusPx * 0.3 && this.x <= p.x1 + i.radiusPx * 0.3);
  }

  /** The first free edge crossed between two heights at the current x (falling onto it). */
  private landingBetween(env: DesktopEnvironment, i: PerchInput, fromY: number, toY: number): Perch | null {
    const hits = perches(env, 1)
      .filter((p) => this.x >= p.x0 + i.radiusPx * 0.3 && this.x <= p.x1 - i.radiusPx * 0.3)
      .filter((p) => p.y - i.radiusPx > fromY + 0.5 && p.y - i.radiusPx <= toY)
      .sort((a, b) => a.y - b.y);
    return hits[0] ?? null;
  }

  private floorY(i: PerchInput): number {
    const env = i.env;
    if (!env) return i.laneY;
    const m = env.monitors.find((mon) => this.x >= mon.workArea.x && this.x < mon.workArea.x + mon.workArea.w) ?? env.monitors[0];
    return m ? Math.min(env.surface.h, m.workArea.y + m.workArea.h) : env.surface.h;
  }

  // ── moving ─────────────────────────────────────────────────────────────────

  private hopMs(x0: number, x1: number, speed: number): number {
    return Math.max(this.cfg.minHopMs, (Math.abs(x1 - x0) / speed) * 1000);
  }

  private arcTarget(env: DesktopEnvironment | null): { x: number; y: number } | null {
    if (!this.arc) return null;
    if (this.arc.abs) return this.arc.abs;
    const rect = this.support(env);
    if (!rect || !this.arc.rel) return null;
    // The landing spot moves with its edge (a window dragged while it jumps).
    return { x: rect.x + this.arc.rel.x, y: rect.y + this.arc.rel.y };
  }

  /** Advance along the arc toward `to`; true on landing. */
  private stepArc(dtMs: number, to: { x: number; y: number }): boolean {
    const a = this.arc!;
    a.t = Math.min(a.ms, a.t + dtMs);
    const s = a.t / a.ms;
    // Up, over, down: a quadratic Bézier whose highest point is exactly `top` (lift above the higher
    // end, never above the screen), whatever the two heights.
    const top = Math.max(this.minY, Math.min(a.from.y, to.y) - this.cfg.hopLiftPx);
    const cx = (a.from.x + to.x) / 2;
    const cy = top - Math.sqrt(Math.max(0, (a.from.y - top) * (to.y - top)));
    const u = 1 - s;
    const nx = u * u * a.from.x + 2 * u * s * cx + s * s * to.x;
    const ny = u * u * a.from.y + 2 * u * s * cy + s * s * to.y;
    const dt = dtMs / 1000 || 1;
    this.vx = (nx - this.x) / dt;
    this.vy = (ny - this.y) / dt;
    this.x = nx;
    this.y = ny;
    return s >= 1;
  }

  private startFall(): void {
    this.goal = 'fall';
    this.on = null;
    this.arc = null;
    this.vy = Math.max(0, this.vy);
    this.vx = Math.max(-200, Math.min(200, this.vx));
  }

  private startReturn(i: PerchInput, pace: 'calm' | 'hurry'): void {
    this.goal = 'return';
    this.on = null;
    const speed = pace === 'hurry' ? this.cfg.recallSpeed : this.cfg.hopSpeed;
    this.arc = { from: { x: this.x, y: this.y }, rel: null, abs: { x: i.laneX, y: i.laneY }, t: 0, ms: this.hopMs(this.x, i.laneX, speed) * (pace === 'hurry' ? 0.6 : 1) };
  }
}
