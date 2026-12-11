import { bodyAnchors, type BodyAnchors } from './anchors';
import { OneEuro } from './one-euro';
import type { Pt, VisionObservation } from './types';

/**
 * How a character moves through space: a director-tunable data profile.
 * The controller is shared; each character supplies its own profile.
 */
export interface SpatialProfile {
  /** Spring stiffness toward the target (1/s²). Higher = snappier. */
  stiffness: number;
  /** Damping ratio: < 1 overshoots a little (bouncy), 1 settles exactly. */
  damping: number;
  /** How long a trip behind the person, from one side to the other, takes. */
  crossMs: number;
  /** Hover bob amplitude (fraction of shoulder span) and rate. */
  bob: number;
  bobHz: number;
  /** Apparent size as a fraction of the person's shoulder span. */
  size: number;
}

/** Spatial intents for S0. More (explore_background, observe_region, …) come with room depth. */
export type SpatialIntent = { kind: 'hover_near_user'; side?: 'left' | 'right' } | { kind: 'navigate_behind_user' } | { kind: 'hold_position' };

export interface SpatialPose {
  /** Centre of the character, normalized to the displayed frame. */
  x: number;
  y: number;
  /** Diameter as a fraction of frame width. */
  size: number;
  /** 0 = in front of the person, 1 = fully behind (drawn under their cut-out). */
  behind: number;
  side: 'left' | 'right';
  tracking: 'ok' | 'holding' | 'lost';
  crossing: boolean;
}

/** Below this, a pose is not trusted. */
const MIN_CONFIDENCE = 0.4;
/** Hold still this long after tracking drops before settling somewhere safe. */
const HOLD_MS = 1500;
/** Before the first sighting, wait offscreen-ish at a neutral spot. */
const START: Pt = { x: 0.78, y: 0.42 };
const START_SPAN = 0.25;

/**
 * Deterministic companion controller: resolves an intent into a target from
 * body-relative anchors and moves toward it with spring physics (inertia,
 * overshoot, settling), never glued to raw tracking. Survives tracking loss
 * without jumps: it holds, then eases to the last good place, and resumes.
 */
export class CompanionController {
  private pos: Pt = { ...START };
  private vel: Pt = { x: 0, y: 0 };
  private span = START_SPAN;
  private behindAmt = 0;
  private side: 'left' | 'right' = 'right';
  private intent: SpatialIntent = { kind: 'hover_near_user' };
  private cross: { from: 'left' | 'right'; s: number } | null = null;
  private lastGood: BodyAnchors | null = null;
  private lostMs = 0;
  private time = 0;
  private sidePicked = false;
  private readonly f = { lx: new OneEuro(), ly: new OneEuro(), rx: new OneEuro(), ry: new OneEuro(), hx: new OneEuro(), hy: new OneEuro(), span: new OneEuro(0.6, 0.2) };
  /** Keep the character behind the person while hovering (a director toggle). */
  stayBehind = false;

  constructor(
    public profile: SpatialProfile,
    private readonly aspect = 16 / 9,
  ) {}

  setIntent(intent: SpatialIntent): void {
    if (intent.kind === 'navigate_behind_user') {
      if (!this.cross) this.cross = { from: this.side, s: 0 };
      return;
    }
    if (intent.kind === 'hover_near_user' && intent.side && intent.side !== this.side && !this.cross) {
      this.cross = { from: this.side, s: 0 };
    }
    this.intent = intent;
  }

  /** Advance by dtMs with the latest observation (null = no new frame this tick). */
  update(dtMs: number, obs: VisionObservation | null): SpatialPose {
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
    this.time += dt;
    const p = obs?.person;
    const good = p && p.confidence >= MIN_CONFIDENCE ? p : null;
    if (good) {
      const a = bodyAnchors(good, this.aspect);
      this.lastGood = {
        ...a,
        left: { x: this.f.lx.filter(a.left.x, dt), y: this.f.ly.filter(a.left.y, dt) },
        right: { x: this.f.rx.filter(a.right.x, dt), y: this.f.ry.filter(a.right.y, dt) },
        head: { x: this.f.hx.filter(a.head.x, dt), y: this.f.hy.filter(a.head.y, dt) },
        span: this.f.span.filter(a.span, dt),
      };
      this.lostMs = 0;
      if (!this.sidePicked) {
        // First sighting: take the side with more room in the frame.
        this.side = this.lastGood.left.x > 1 - this.lastGood.right.x ? 'left' : 'right';
        this.sidePicked = true;
      }
    } else if (obs) {
      this.lostMs += dtMs;
    }
    const tracking: SpatialPose['tracking'] = this.lostMs === 0 ? (this.lastGood ? 'ok' : 'lost') : this.lostMs < HOLD_MS ? 'holding' : 'lost';
    const a = this.lastGood;

    // If the hover side runs off the frame (the person moved to an edge), go around to the other side.
    if (a && tracking === 'ok' && !this.cross && this.intent.kind === 'hover_near_user') {
      const spot = a[this.side];
      if (spot.x < 0.04 || spot.x > 0.96) this.cross = { from: this.side, s: 0 };
    }

    let target: Pt = this.pos;
    let wantBehind = this.stayBehind ? 1 : 0;
    let scaleDip = 0;
    if (a && this.cross) {
      // Behind the person: an arc from one side, behind the head, to the other. Progress pauses while tracking is unsure.
      if (tracking === 'ok') this.cross.s = Math.min(1, this.cross.s + (dtMs / this.profile.crossMs));
      // Duck in quickly, linger behind the head, then come out: slow in the middle (still monotonic).
      const s = this.cross.s + 0.12 * Math.sin(2 * Math.PI * this.cross.s);
      const A = a[this.cross.from];
      const B = a[this.cross.from === 'left' ? 'right' : 'left'];
      const C = a.head;
      target = { x: (1 - s) ** 2 * A.x + 2 * (1 - s) * s * C.x + s ** 2 * B.x, y: (1 - s) ** 2 * A.y + 2 * (1 - s) * s * C.y + s ** 2 * B.y };
      wantBehind = Math.max(wantBehind, window01(this.cross.s, 0.08, 0.3, 0.7, 0.92));
      scaleDip = 0.18 * Math.sin(Math.PI * this.cross.s);
      if (this.cross.s >= 1) {
        this.side = this.cross.from === 'left' ? 'right' : 'left';
        this.cross = null;
      }
    } else if (a && this.intent.kind === 'hover_near_user') {
      target = a[this.side];
    } else if (this.intent.kind === 'hold_position') {
      target = this.pos;
    } else if (a) {
      target = a[this.side];
    }
    if (!a) target = START;

    // Spring toward the target (semi-implicit Euler): inertia, a little overshoot, settling.
    const k = this.profile.stiffness * (tracking === 'lost' && a ? 0.35 : 1);
    const c = 2 * this.profile.damping * Math.sqrt(k);
    for (const axis of ['x', 'y'] as const) {
      this.vel[axis] += (k * (target[axis] - this.pos[axis]) - c * this.vel[axis]) * dt;
      this.pos[axis] += this.vel[axis] * dt;
    }
    this.behindAmt += (wantBehind - this.behindAmt) * Math.min(1, dt * 8);
    if (a) this.span += (a.span - this.span) * Math.min(1, dt * 3);

    const bob = this.profile.bob * this.span * (tracking === 'ok' ? 1 : 0.4);
    return {
      x: this.pos.x + 0.3 * bob * Math.sin(this.time * Math.PI * 2 * this.profile.bobHz * 0.7),
      y: this.pos.y + bob * Math.sin(this.time * Math.PI * 2 * this.profile.bobHz),
      size: this.span * this.profile.size * (1 - scaleDip),
      behind: this.behindAmt,
      side: this.side,
      tracking,
      crossing: this.cross !== null,
    };
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** 0 before a, ramps up to 1 by b, holds, ramps down to 0 by d. */
function window01(t: number, a: number, b: number, c: number, d: number): number {
  if (t <= a || t >= d) return 0;
  if (t < b) return smooth((t - a) / (b - a));
  if (t > c) return smooth((d - t) / (d - c));
  return 1;
}
