import { bodyAnchors, discTouchesBody, type BodyAnchors } from './anchors';
import { OneEuro } from './one-euro';
import type { PersonOccupancy, Pt, VisionObservation } from './types';

/**
 * How a character moves through space: a director-tunable data profile.
 * The controller is shared; each character supplies its own profile.
 */
export interface SpatialProfile {
  /** Spring stiffness toward the target (1/s²). Higher = snappier. */
  stiffness: number;
  /** Damping ratio: < 1 overshoots a little (bouncy), 1 settles exactly. */
  damping: number;
  /** When following: 0 keeps right up with you, near 1 trails far behind (a softer spring). */
  followLag: number;
  /** How long a trip behind the person, from one side to the other, takes. */
  crossMs: number;
  /** Hover bob amplitude (fraction of shoulder span) and rate. */
  bob: number;
  bobHz: number;
  /** Apparent size as a fraction of the person's shoulder span. */
  size: number;
  /** Where it sits: out from the shoulder and up, in shoulder widths. */
  out: number;
  lift: number;
  /**
   * How far its spot must move (in shoulder widths) before it follows: 0 follows every move;
   * larger holds a stable observation point and only relocates for real moves.
   */
  deadband: number;
}

/**
 * Spatial intents (docs/SPATIAL.md). More (explore_background, observe_region, return_to_user)
 * come with room depth.
 * - hover_near_user: stays by one shoulder (optionally a chosen side), going around if it runs out of frame.
 * - follow_user: like hover, but lags more, and when the person moves across the frame it goes
 *   round behind them to the trailing side, so it comes *after* them.
 * - navigate_behind_user: one trip behind the person to the other side; the standing intent is kept.
 * - hold_position: stays where it is in the frame, whatever the person does, until another intent.
 */
export type SpatialIntent =
  | { kind: 'hover_near_user'; side?: 'left' | 'right' }
  | { kind: 'follow_user' }
  | { kind: 'navigate_behind_user' }
  | { kind: 'hold_position' };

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
  /** The standing intent (a trip behind is shown by `crossing`). */
  intent: Exclude<SpatialIntent['kind'], 'navigate_behind_user'>;
  /**
   * The person's distance from the camera, relative to where they were when first seen
   * (1 = same, 2 = twice as far). Null until a reference is taken. Not metric.
   */
  userDepth: number | null;
  /** The character's own relative depth on the same scale: a little further than the person while behind them. */
  depth: number | null;
}

/**
 * The part of the character that must be clear of the person before it may switch between
 * behind and in front (radius as a fraction of its diameter): the dots plus the brighter
 * part of the dark backing glow.
 */
const CLEAR_RADIUS = 0.65;
/** The largest bump a poke or a throw can give (normalized units per second). */
const NUDGE_MAX = 2.5;
/** Carried: how far above the hand it rides, in character diameters. */
export const CARRY_LIFT = 0.45;
/** Below this, a pose is not trusted. */
const MIN_CONFIDENCE = 0.4;
/** Hold still this long after tracking drops before settling somewhere safe. */
const HOLD_MS = 1500;
/** Before the first sighting, wait offscreen-ish at a neutral spot. */
const START: Pt = { x: 0.78, y: 0.42 };
const START_SPAN = 0.25;
/** Good sightings used to take the depth reference (about 2/3 s of vision at 30 fps). */
const REF_SAMPLES = 20;
/** How much further than the person the character is when fully behind them (relative depth). */
const BEHIND_GAP = 0.15;
/** Following: the person counts as moving across the frame above this speed (frame widths/s), for this long. */
const TRAIL_SPEED = 0.06;
const TRAIL_MS = 350;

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
  private holdAt: Pt | null = null;
  /** The spot it's settled on, for profiles with a deadband. */
  private settled: Pt | null = null;
  private settledSide: 'left' | 'right' | null = null;
  private headVx = 0;
  private lastHead: { x: number; t: number } | null = null;
  private movingMs = 0;
  private refSamples: Array<{ span: number; neck: number }> = [];
  private ref: { span: number; neck: number } | null = null;
  private scale = 0;
  private readonly f = {
    lx: new OneEuro(), ly: new OneEuro(), rx: new OneEuro(), ry: new OneEuro(), hx: new OneEuro(), hy: new OneEuro(),
    span: new OneEuro(0.6, 0.2), neck: new OneEuro(0.6, 0.2),
  };
  /** Keep the character behind the person while hovering (a director toggle). */
  stayBehind = false;
  /**
   * Being touched (petted): stay where it is, under the hand, instead of heading for its
   * anchor; the standing intent resumes when this is cleared.
   */
  attending = false;
  private attendAt: Pt | null = null;
  private carryAt: Pt | null = null;

  private carryInside = false;

  /**
   * Carried in a hand (display coordinates), or null to let go. While carried it rides on a
   * tighter spring, in front of the person, without bobbing: just above the hand, or `inside`
   * it (held in a fist), centred on the hand.
   */
  carry(at: Pt | null, inside = false): void {
    this.carryAt = at ? { ...at } : null;
    this.carryInside = inside;
  }

  get carried(): boolean {
    return this.carryAt !== null;
  }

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
    this.holdAt = null;
    this.movingMs = 0;
  }

  /**
   * A physical bump (a poke): a kick of velocity in frame widths per second, which the
   * spring then brings back. Capped so it can never fling the character off screen.
   */
  nudge(vx: number, vy: number): void {
    const n = Math.hypot(vx, vy);
    const k = n > NUDGE_MAX ? NUDGE_MAX / n : 1;
    this.vel.x += vx * k;
    this.vel.y += vy * k;
  }

  get currentIntent(): SpatialIntent['kind'] {
    return this.intent.kind;
  }

  /** Take a new distance reference from the next sightings (e.g. after moving the camera or the chair). */
  resetDepthReference(): void {
    this.refSamples = [];
    this.ref = null;
  }

  /**
   * Advance by dtMs with the latest observation (null = no new frame this tick). `occupancy`
   * (e.g. from a fresh person mask) says exactly where the person is; without it the
   * controller uses an outline estimated from the pose.
   */
  update(dtMs: number, obs: VisionObservation | null, occupancy?: PersonOccupancy | null): SpatialPose {
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
    if (!this.attending) this.attendAt = null;
    this.time += dt;
    const p = obs?.person;
    const good = p && p.confidence >= MIN_CONFIDENCE ? p : null;
    if (good) {
      const a = bodyAnchors(good, this.aspect, { out: this.profile.out, up: this.profile.lift });
      this.lastGood = {
        ...a,
        left: { x: this.f.lx.filter(a.left.x, dt), y: this.f.ly.filter(a.left.y, dt) },
        right: { x: this.f.rx.filter(a.right.x, dt), y: this.f.ry.filter(a.right.y, dt) },
        head: { x: this.f.hx.filter(a.head.x, dt), y: this.f.hy.filter(a.head.y, dt) },
        span: this.f.span.filter(a.span, dt),
        neck: this.f.neck.filter(a.neck, dt),
      };
      this.lostMs = 0;
      this.observeDepth(this.lastGood);
      this.observeMotion(this.lastGood.head.x);
      if (!this.sidePicked) {
        // First sighting: take the side with more room in the frame.
        this.side = this.lastGood.left.x > 1 - this.lastGood.right.x ? 'left' : 'right';
        this.sidePicked = true;
      }
    } else if (obs) {
      this.lostMs += dtMs;
      this.lastHead = null;
      this.movingMs = 0;
    }
    const tracking: SpatialPose['tracking'] = this.lostMs === 0 ? (this.lastGood ? 'ok' : 'lost') : this.lostMs < HOLD_MS ? 'holding' : 'lost';
    const a = this.lastGood;

    const near = this.intent.kind === 'hover_near_user' || this.intent.kind === 'follow_user';
    // If its side runs off the frame (the person moved to an edge), go around to the other side.
    if (a && tracking === 'ok' && !this.cross && near) {
      const spot = a[this.side];
      if (spot.x < 0.04 || spot.x > 0.96) this.cross = { from: this.side, s: 0 };
    }
    // Following: when the person keeps moving across the frame, go round to the trailing side.
    if (a && tracking === 'ok' && !this.cross && this.intent.kind === 'follow_user' && this.movingMs >= TRAIL_MS) {
      const trailing = this.headVx > 0 ? 'left' : 'right';
      if (trailing !== this.side) this.cross = { from: this.side, s: 0 };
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
      // Behind for the whole trip. When the order may actually change is decided below.
      wantBehind = 1;
      scaleDip = 0.18 * Math.sin(Math.PI * this.cross.s);
      if (this.cross.s >= 1) {
        this.side = this.cross.from === 'left' ? 'right' : 'left';
        this.cross = null;
      }
    } else if (this.carryAt) {
      target = { x: this.carryAt.x, y: this.carryAt.y - (this.carryInside ? 0 : CARRY_LIFT * this.span * this.profile.size * this.aspect) };
      wantBehind = 0;
    } else if (this.attending) {
      this.attendAt ??= { ...this.pos };
      target = this.attendAt;
    } else if (this.intent.kind === 'hold_position') {
      this.holdAt ??= { ...this.pos };
      target = this.holdAt;
    } else if (a) {
      target = this.settle(a[this.side], a.span);
    }
    if (!a && this.intent.kind !== 'hold_position' && !this.carryAt) target = START;

    // Spring toward the target (semi-implicit Euler): inertia, a little overshoot, settling.
    const lag = this.intent.kind === 'follow_user' && !this.cross ? 1 - this.profile.followLag : 1;
    const k = this.carryAt ? Math.max(this.profile.stiffness * 2.5, 30) : this.profile.stiffness * lag * (tracking === 'lost' && a ? 0.35 : 1);
    const c = 2 * this.profile.damping * Math.sqrt(k);
    for (const axis of ['x', 'y'] as const) {
      this.vel[axis] += (k * (target[axis] - this.pos[axis]) - c * this.vel[axis]) * dt;
      this.pos[axis] += this.vel[axis] * dt;
    }
    if (a) this.span += (this.robustScale(a) - this.span) * Math.min(1, dt * 3);
    const userDepth = this.ref ? this.ref.span / Math.max(1e-4, this.span) : null;

    const bob = this.carryAt ? 0 : this.profile.bob * this.span * (tracking === 'ok' ? 1 : 0.4);
    const x = this.pos.x + 0.3 * bob * Math.sin(this.time * Math.PI * 2 * this.profile.bobHz * 0.7);
    const y = this.pos.y + bob * Math.sin(this.time * Math.PI * 2 * this.profile.bobHz);
    const size = this.span * this.profile.size * (1 - scaleDip);

    // Behind or in front only shows where the character overlaps the person. So the order
    // switches only while it is clear of them (invisibly), and holds while it overlaps:
    // it never fades through the body, going in or coming out.
    const r = CLEAR_RADIUS * size;
    const touching = occupancy ? occupancy.touches({ x, y }, r) : a ? discTouchesBody(a, { x, y }, r, this.aspect) : false;
    if (!touching) this.behindAmt = wantBehind;

    return {
      x,
      y,
      size,
      behind: this.behindAmt,
      side: this.side,
      tracking,
      crossing: this.cross !== null,
      intent: this.intent.kind === 'navigate_behind_user' ? 'hover_near_user' : this.intent.kind,
      userDepth,
      depth: userDepth === null ? null : userDepth * (1 + BEHIND_GAP * this.behindAmt),
    };
  }

  /**
   * With a deadband, keep the settled spot until the anchor has moved far enough away, then
   * jump the target there in one go (the spring makes it one deliberate move).
   */
  private settle(anchor: Pt, span: number): Pt {
    const band = this.profile.deadband * span;
    if (band <= 0) return anchor;
    const s = this.settled;
    if (!s || this.settledSide !== this.side || Math.hypot(anchor.x - s.x, (anchor.y - s.y) / this.aspect) > band) {
      this.settled = { ...anchor };
      this.settledSide = this.side;
    }
    return this.settled!;
  }

  /** Collect the first good sightings into a distance reference (medians, so one bad frame can't skew it). */
  private observeDepth(a: BodyAnchors): void {
    if (this.ref) return;
    this.refSamples.push({ span: a.span, neck: a.neck });
    if (this.refSamples.length < REF_SAMPLES) return;
    const med = (xs: number[]) => xs.sort((p, q) => p - q)[xs.length >> 1]!;
    this.ref = { span: med(this.refSamples.map((r) => r.span)), neck: med(this.refSamples.map((r) => r.neck)) };
    this.refSamples = [];
  }

  /**
   * The person's apparent size, robust to turning: shoulder width, or the neck height
   * converted to shoulder units, whichever is larger. Turning shrinks only the shoulders;
   * stepping back shrinks both.
   */
  private robustScale(a: BodyAnchors): number {
    if (!this.ref) return a.span;
    return Math.max(a.span, (a.neck * this.ref.span) / this.ref.neck);
  }

  /** Track how fast the head moves across the frame, and for how long it has kept moving one way. */
  private observeMotion(x: number): void {
    const prev = this.lastHead;
    this.lastHead = { x, t: this.time };
    if (!prev) return;
    const dts = this.time - prev.t;
    if (dts <= 0) return;
    const v = (x - prev.x) / dts;
    this.headVx += (v - this.headVx) * Math.min(1, dts * 6);
    const sameWay = Math.abs(this.headVx) > TRAIL_SPEED;
    this.movingMs = sameWay ? this.movingMs + dts * 1000 : 0;
  }
}
