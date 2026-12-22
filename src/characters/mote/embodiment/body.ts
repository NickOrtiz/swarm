import { createRng, type Embodiment, type ExpressionIntent, type FocusPoint, type Formation, type FormationSlot, type Rng } from '../../../core';
import type { OutlineEdge, Point3 } from './objects3d';
import { blendPose, clamp01, hash01, NEUTRAL, performPose, smooth, type Pose } from '../expressions/performances';
import type { AudioFeatures, AudioReactive } from '../../../perception/audio';
import { DEFAULT_TUNING, type MoteTuning } from '../tuning';
import { textDots, type Point } from './font';
import { isFigureId, symbolPoints } from './symbols';
import { SYMBOLS, type FaceSymbol, type SymbolId } from '../../../core';
import { FACES } from './faces';
import type { Utterance } from '../../../communication/sound';
import { sampleTrack, voiceTrack, type VoiceFrame, type VoiceTrack } from '../voice/motion';
import { hourglassLayout, sandAbove, sandSlot, streamPoint, STREAM_DOTS, type HourglassLayout } from './hourglass';
import { ARRIVE_S, arriving, gathering, leaving, LEAVE_S, noteHeld, noteLayout, noteOpen, NOTE_RANK, ribbon, type NoteSpot } from './transit';
import { BED_S, bedMove, laid, LAY_S, NEST_STILL_S, nestLayout, type NestSlot } from './nest';

/** A point on the presentation surface, normalized (0..1, y down). */
export interface SurfacePoint {
  x: number;
  y: number;
}
/** 3D objects: turning speed (rad/s), the tip toward the viewer, and size on screen. */
const OBJ3D_TURN = 0.3;
const OBJ3D_TIP_COS = Math.cos(0.32);
const OBJ3D_TIP_SIN = Math.sin(0.32);
const OBJ3D_SCALE = 1.85;
const OBJ3D_START = 1.2;
/**
 * Filing a saved note into the brain (seconds from the start): the brain forms, the note's dot
 * comes in from the front, travels to its fold and settles (a ripple and signals run out), then
 * the brain lets go. A save waits for a quiet moment, at most FILE_WAIT, so it never interrupts.
 */
const FILE_ARRIVE = 0.45;
const FILE_SETTLE = 1.5;
const FILE_RELEASE = 2.6;
const FILE_WAIT = 20;
/** Longest line between two object points (body units, before scaling): folds, not chords. */
const OBJ3D_EDGE_MAX = 0.2;
/** Gravity for a thrown body (body units/s²) and where its centre lands. */
const GRAVITY = 24;
const FLOOR_Y = 0.15;
const FLIGHT_MAX_S = 1.8;

/** Sound starts ~30 ms after it is scheduled; the body waits the same. */
const VOICE_LATENCY_S = 0.03;
const NO_VOICE: VoiceFrame = { level: 0, pitch: 0, fizz: 0 };

/**
 * Mote's particle body. Headless (no DOM/Canvas) so it can be stepped in
 * tests; a separate renderer draws it.
 *
 * World units: the resting body has a radius of ~1. y points down. The anchor
 * (0, 0) is the middle of the presentation surface.
 */
export interface Particle {
  /** Stable for the life of the body; particles never teleport or respawn. */
  readonly id: number;
  /** Home offset within the resting silhouette. */
  readonly hx: number;
  readonly hy: number;
  /** Home depth: the resting silhouette is a ball, so the body can turn. */
  readonly hz: number;
  /** Current depth after the turn, -1 (far) .. 1 (near); renderers size/brighten by it. */
  depth: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly size: number;
  readonly glow: number;
  readonly phase: number;
  readonly freq: number;
  readonly stiffness: number;
  readonly accent: boolean;
  /** 0..1 visibility; dots not needed for a sign hide behind it (they never vanish or respawn). */
  vis: number;
  /** Brightness multiplier (loading-ring glow, dimming around a highlight). */
  lum: number;
  /** Seconds this dot trails behind the body's path (negative = runs ahead, a leader). */
  lag: number;
  /** 0..1 — fades wandering dots as they get farther from the body. */
  fade: number;
  /** 0..1 — a wave of thought passing through this dot right now (searching itself, a ripple). */
  spark: number;
}

export const FIXED_DT = 1 / 120;
const MAX_FRAME_S = 0.1;
/** Path history for the chase/tail: 1.5 s of centre positions at the fixed step. */
const TRAIL_N = 180;
/** Longest delay (s) for the rearmost dots at Trail = 1. */
const MAX_LAG_S = 0.42;
/** How far ahead (s) leaders run at Trail = 1. */
const LEAD_S = 0.09;
const CROSSFADE_S = 0.3;
/**
 * Swimming along (a host strolling the body across a surface): limbs take turns reaching ahead.
 * Each limb is one leader dot that darts out in front, high or low, with a little school of dots
 * streaming after it; then it grips, the body surges up to it, and the limb melts back in.
 * World units (the ball is ~1); a stroke is one limb's reach and pull.
 */
/** Ways the swarm travels while it strolls; one per stroll, now and then switching on a long one. */
export type GaitStyle = 'crawl' | 'roll' | 'hop' | 'eel' | 'inchworm';
export const GAIT_STYLES: readonly GaitStyle[] = ['crawl', 'roll', 'hop', 'eel', 'inchworm'];

/** The travelling styles besides crawling (tentacles). World units; the ball is ~1. */
const STYLE = {
  /** A long stroll changes style after this long (s, randomised between). */
  switchAfter: [6, 11] as const,
  /** Roll: tumbles as a whole ball of bees: radius for the turn rate (smaller turns faster), and how
   * bright the two bands riding round it are (so the turn shows on a full ball). */
  rollRadius: 0.75,
  rollMark: 1.4,
  /** Hop: one hop per this distance, this high, squashing on landing and stretching in the air. */
  hopLength: 1.8,
  hopHeight: 0.9,
  hopSquash: 0.24,
  /** Eel: stretched into a ribbon with a wave running down it, bigger at the tail. */
  eelStretch: 2.1,
  eelThin: 0.4,
  eelWave: 0.38,
  eelWaveSpeed: 8,
  /** Inchworm: stretches forward then bunches up with a hump, once per this distance. */
  inchLength: 1.5,
  inchStretch: 0.35,
  inchHump: 0.45,
} as const;

const STROKE = {
  /** At most this many limbs out at once; each takes 12–24 dots besides its leader. */
  maxLimbs: 4,
  schoolMin: 12,
  schoolMax: 24,
  /** The base of the limb traces the leader's path this much later (s) than its tip. */
  followLag: 0.42,
  /** Half the limb's girth at the base and at the tip (it tapers like a tentacle). */
  girthBase: 0.4,
  girthTip: 0.05,
  /** Tentacle curl: a bend away from the middle (high limbs curl up, low ones down), and a wave running down it. */
  curl: 0.45,
  wave: 0.28,
  waveSpeed: 7,
  waveLength: 1.3,
  /** How far out the leader reaches (each limb 70–120% of it); vertical reach is flattened to fit the lane. */
  reach: 2.6,
  flatten: 0.6,
  /** A limb's direction from straight ahead (radians, up to this either way); some reach down and back, like legs. */
  spread: 1.2,
  backChance: 0.2,
  /** A typical stroke's length (s): slower at an amble, quicker when it hurries. Each limb varies it. */
  periodSlow: 1.5,
  periodFast: 0.7,
  /** A new limb sets off every so often (a share of the stroke length, randomised). */
  gapMin: 0.15,
  gapMax: 0.55,
  /** Part of a stroke spent reaching out; the rest is the pull. */
  reachFrac: 0.42,
  /** The pull's surge: a forward kick to the body (units/s), from limbs that reach forward. */
  surge: 0.5,
  /** Swims between these speeds (units/s); faster (a recall) it zips. */
  minSpeed: 0.35,
  maxSpeed: 7,
  /** Limbs keep going this long after it stops (s), then settle in. */
  linger: 0.9,
  /** The body churns while it swims: a slow sway of the whole swarm (radians) and eddies running through it (units). */
  sway: 0.45,
  eddy: 0.22,
  /** Stragglers: up to this many dots left behind at a time, lagging on the body's path, then hurrying to catch up. */
  stragglers: 6,
  straggleLag: [0.45, 1.1] as const,
  straggleFor: [0.5, 1.3] as const,
} as const;
const SIGN_PITCH = 0.13;
/** Searching itself: a wave of light runs out from the centre every WAVE_PERIOD seconds to WAVE_REACH. */
const WAVE_PERIOD = 1.5;
const WAVE_REACH = 1.3;
const WAVE_WIDTH = 0.2;
/** Reaching outward (external research): how many feeler dots, and how far out they go. */
const REACH_COUNT = 7;
const REACH_OUT = 1.25;
/** Finders (searching its own notes): how many dots hop through the body, and a hop's length (s). */
const FINDER_COUNT = 10;
const FINDER_HOP_S = 0.62;
/** Waking: the part of the stretch before the shake, which sweeps the nest back up. */
const WAKE_SHAKE = 0.42;
/** The part of a hop spent travelling; the rest is spent at the spot, checking it. */
const FINDER_TRAVEL = 0.55;
/** A one-off ripple (knowledge saved): speed (units/s) and life (s). */
const RIPPLE_SPEED = 1.7;
const RIPPLE_LIFE = 1.5;
/** A tint spreads from the dot holding the answer at this speed (units/s), with this soft edge. */
const TINT_SPREAD = 1.9;
const TINT_EDGE = 0.4;
/** Heavy music: how many spikes the outline breaks into. */
const SPIKE_COUNT = 7;
/** Chill music: the ring the outer dots orbit in (radius, vertical squash, tilt, rad/s) and its share of dots. */
const ORBIT_R = 2.05;
const ORBIT_SQUASH = 0.26;
const ORBIT_TILT = -0.28;
const ORBIT_SPEED = 0.45;
const ORBIT_SHARE = 0.3;

/**
 * The tuner's scale: ticks along the needle's path, in cents, and how far above (−) or below (+)
 * the path each dot sits. The centre tick is taller and frames the needle from above and below,
 * so dead centre is plain to see.
 */
export const TUNER_TICKS: readonly { cents: number; dy: number }[] = [
  { cents: 0, dy: -0.3 },
  { cents: 0, dy: -0.52 },
  { cents: 0, dy: 0.3 },
  { cents: -10, dy: -0.3 },
  { cents: 10, dy: -0.3 },
  { cents: -25, dy: -0.3 },
  { cents: 25, dy: -0.3 },
  { cents: -50, dy: -0.3 },
  { cents: 50, dy: -0.3 },
];

/** Where the tuner's needle sits for a reading (world units; the path is a shallow arc above the note). */
export function needlePoint(cents: number): { x: number; y: number } {
  const lean = Math.max(-1, Math.min(1, cents / 50));
  return { x: lean * 1.7, y: SIGN_Y - 1.75 + 0.25 * lean * lean };
}
const SIGN_Y = -0.35;
const SCOUT_COUNT = 4;
/** Pointing at something on screen (a found note's source card): a dotted line of this many dots. */
const POINT_DOTS = 9;
const PUFF_COUNT = 3;
const TAU = Math.PI * 2;

/** While a face shows, other dots clear out of this radius (body units) into a band out to FACE_RIM. */
const FACE_CLEAR = 0.72;
const FACE_RIM = 1.04;

/** Pixel size of one world unit for a surface. Shared with the renderer. */
export function unitPx(widthPx: number, heightPx: number): number {
  return Math.max(24, Math.min(widthPx, heightPx) * 0.11);
}

interface Performance {
  intent: ExpressionIntent;
  startedAt: number;
  from: Pose;
  scouts: number[];
  strayId: number;
  strayDir: { x: number; y: number };
  variation: number;
  /** Particle standing in for the result (stable per result id); -1 if none. */
  highlightId: number;
  /** Particles standing in for the other available results. */
  alternateIds: number[];
}

export class MoteBody implements Embodiment, AudioReactive {
  particles: Particle[] = [];
  /** Center of mass (spring-driven, carries inertia). */
  readonly center = { x: 0, y: 0, vx: 0, vy: 0 };
  tilt = 0;
  private tiltV = 0;
  brightness = 0.45;
  /** Camera for the renderer: zoom and the (weighted) world point it centres on. */
  readonly camera = { zoom: 1, x: 0, y: 0 };
  /** The particle representing a retrieval result, and how lit it is. */
  highlightId = -1;
  highlightAmount = 0;
  /** Other available results: shown as quieter accent dots. */
  alternateIds: number[] = [];
  private focus = { x: 0, y: 0 };
  private ringPhase = 0;
  private ringRank: Float64Array = new Float64Array(0);
  /** Leaving for another device, gone, or arriving from one (transit.ts). Null: simply here. */
  private transit: { mode: 'out' | 'gone' | 'in'; start: number; edge: { x: number; y: number }; rank: Float64Array; note: Map<number, NoteSpot> | null } | null = null;
  /** Sim time, seconds. */
  private fixedUnit: number | null = null;
  time = 0;

  private tuning: MoteTuning;

  get reducedMotion(): boolean {
    return this.tuning.reducedMotion;
  }

  /** Render-only look settings (no effect on physics). */
  get look(): { glow: number; links: number; colors: number } {
    return { glow: this.tuning.glow, links: this.tuning.links, colors: this.tuning.colors };
  }

  /** 0..1 — how much the dots are currently forming a sign or symbol (renderers quiet links). */
  figureAmount = 0;

  // Chase/tail: path history of the centre, a smoothed travel direction and the current leaders.
  private readonly trailX = new Float64Array(TRAIL_N);
  private readonly trailY = new Float64Array(TRAIL_N);
  private trailHead = -1;
  private moveDir = { x: 1, y: 0 };
  private moving = 0;
  /** Dots that currently lead a movement (they run ahead; the rest chase). */
  leaders: number[] = [];
  /** Turn of the ball around its vertical axis (radians). */
  private spinAngle = 0;

  // Idle strays: a few single dots wander off and come back (embodiment texture, not runtime events).
  private ambient: Array<{ id: number; start: number; dur: number; dx: number; dy: number; dist: number; curl: number }> = [];
  private ambientGate = 0;
  private ambientTick = -1;

  /** Ids of dots currently wandering (for tests and renderers). */
  get wanderers(): number[] {
    return this.ambient.map((a) => a.id);
  }

  private updateAmbientStrays(dt: number, pose: Pose, reduced: boolean): void {
    const idle = this.perf.intent.kind === 'idle' && this.figureAmount < 0.05 && this.moving < 0.2 && pose.ring < 0.01;
    this.ambientGate += ((idle ? 1 : 0) - this.ambientGate) * Math.min(1, dt * (idle ? 1.5 : 4));
    this.ambient = this.ambient.filter((a) => this.time - a.start < a.dur);
    const amount = this.tuning.strays * (reduced ? 0.4 : 1);
    if (!idle || amount <= 0 || this.particles.length < 20) return;
    // Roll on a 0.25 s grid (hash-based: deterministic, frame-rate independent).
    const tick = Math.floor(this.time * 4);
    if (tick === this.ambientTick) return;
    this.ambientTick = tick;
    const maxAt = Math.round(1 + 4 * amount);
    if (this.ambient.length >= maxAt) return;
    const meanGap = 0.5 + 4 * (1 - amount); // seconds between departures
    if (hash01(tick, this.seed ^ 0x2c1b) > 0.25 / meanGap) return;
    const busy = new Set([...this.ambient.map((a) => a.id), ...this.leaders, this.perf.strayId, this.highlightId]);
    const edge = this.particles.filter((p) => Math.hypot(p.hx, p.hy) > 0.6 && !busy.has(p.id) && p.vis > 0.9);
    if (!edge.length) return;
    const p = edge[Math.floor(hash01(tick, this.seed ^ 0x77) * edge.length)]!;
    const r = Math.hypot(p.hx, p.hy) || 1;
    const a = Math.atan2(p.hy, p.hx) + (hash01(tick, 5) - 0.5) * 0.8;
    this.ambient.push({
      id: p.id,
      start: this.time,
      dur: 3 + 4 * hash01(tick, 11),
      dx: Math.cos(a),
      dy: Math.sin(a),
      dist: (0.5 + 1.6 * hash01(tick, 13)) * (reduced ? 0.4 : 1) / Math.max(r, 0.6),
      curl: (hash01(tick, 17) - 0.5) * 1.2,
    });
  }

  private recordTrail(x: number, y: number): void {
    if (this.trailHead < 0) {
      this.trailX.fill(x);
      this.trailY.fill(y);
      this.trailHead = 0;
    }
    this.trailHead = (this.trailHead + 1) % TRAIL_N;
    this.trailX[this.trailHead] = x;
    this.trailY[this.trailHead] = y;
  }

  /** Where the centre was `lagS` seconds ago (interpolated), written to `this.anchor`. */
  private readonly anchor = { x: 0, y: 0 };
  /** Held inside a hand (0..1, smoothed): packed in and dark, with a few strays wriggling out. */
  private enclosedAmt = 0;
  /** A hand closing around it (host input, and smoothed). */
  private cupWant = 0;
  private cupAmt = 0;
  /** Which way it swirls into the hand this time (chosen as the hand starts to close). */
  private swirlDir = 1;
  /** How far round it has swirled: follows the grasp in, unwinds slowly after the burst. */
  private swirlAmt = 0;
  /** The current grasp: when it began, the edge dots that may slip out, its seed, and whether it has burst. */
  private enclosure: { start: number; pool: number[]; seed: number; burst: boolean } | null = null;
  private trailAt(lagS: number): void {
    const steps = Math.min(TRAIL_N - 2, Math.max(0, lagS / FIXED_DT));
    const i0 = Math.floor(steps);
    const f = steps - i0;
    const a = (this.trailHead - i0 + TRAIL_N) % TRAIL_N;
    const b = (a - 1 + TRAIL_N) % TRAIL_N;
    this.anchor.x = this.trailX[a]! + (this.trailX[b]! - this.trailX[a]!) * f;
    this.anchor.y = this.trailY[a]! + (this.trailY[b]! - this.trailY[a]!) * f;
  }

  /** Swimming: fade it in while the body strolls and out after it stops; run each limb's stroke. */
  private updateStrokes(dt: number, reduced: boolean): void {
    const c = this.center;
    // Pace from the resting spot (the host moves it once a frame, so smooth over a few frames).
    const moved = this.restWas === null ? 0 : Math.abs(this.rest.x - this.restWas);
    this.restWas = this.rest.x;
    this.restSpeed += (moved / dt - this.restSpeed) * Math.min(1, dt * 6);
    const speed = this.restSpeed;
    const able = this.walkOn && !reduced && !this.travel && !this.flight && this.particles.length >= 40;
    if (able && speed > STROKE.minSpeed && speed < STROKE.maxSpeed) this.lastStrideAt = this.time;
    const want = able && speed < STROKE.maxSpeed && this.time - this.lastStrideAt < STROKE.linger ? 1 : 0;
    if (want && this.walkAmt === 0) {
      // A new stroll: a style for it (one it didn't just use, unless one is asked for).
      this.walkCount++;
      this.pickStyle();
    }
    this.walkAmt += (want - this.walkAmt) * Math.min(1, dt * (want > this.walkAmt ? 4 : 2.5));
    if (this.walkAmt < 0.002 && !want) {
      for (const k of GAIT_STYLES) this.styleAmt[k] = 0;
      this.walkAmt = 0;
      if (this.limbs.size) this.limbs.clear();
      if (this.limbDots.size) this.limbDots.clear();
      if (this.stragglers.size) this.stragglers.clear();
      this.nextLimbAt = this.time;
      return;
    }
    const dir = this.moveDir.x >= 0 ? 1 : -1;
    const period = lerp(STROKE.periodSlow, STROKE.periodFast, clamp01(speed / 5));
    if (this.gaitForced ? this.gaitForced !== this.gaitStyle : this.time >= this.styleUntil) this.pickStyle();
    for (const k of GAIT_STYLES) {
      const goal = k === this.gaitStyle ? 1 : 0;
      this.styleAmt[k] += (goal - this.styleAmt[k]) * Math.min(1, dt * 3);
    }
    this.rollAngle += (dir * speed * dt) / STYLE.rollRadius;
    this.hopPhase += (speed * dt) / STYLE.hopLength;
    this.inchPhase += (speed * dt) / STYLE.inchLength;
    // Crawling: now and then another group of dots sets off as a limb, in its own direction.
    if (want && this.gaitStyle === 'crawl' && this.time - this.lastStrideAt < 0.2 && this.time >= this.nextLimbAt && this.limbs.size < STROKE.maxLimbs) {
      const n = this.strokeCount;
      const limb = this.newLimb(dir, period);
      if (limb) this.limbs.set(n, limb);
      this.nextLimbAt = this.time + period * lerp(STROKE.gapMin, STROKE.gapMax, hash01(n, this.seed ^ 0x6a9));
    }
    this.updateStragglers(want === 1);
    const pathMax = Math.ceil(STROKE.followLag / FIXED_DT) + 2;
    for (const [key, limb] of this.limbs) {
      const u = limb.u + dt / limb.dur;
      if (u >= 1) {
        // A stroke ended: its dots go back to the body.
        for (const id of [limb.leader, ...limb.followers]) this.limbDots.delete(id);
        this.limbs.delete(key);
        continue;
      }
      const wasReaching = limb.u < STROKE.reachFrac;
      limb.u = u;
      // Its direction, turned the way the body is going (flattened to fit the lane).
      const ox = Math.cos(limb.angle) * dir;
      const oy = Math.sin(limb.angle) * STROKE.flatten;
      // The body's edge, where the limb leaves and returns.
      const edge = { x: c.x + ox * 0.55, y: c.y + oy * 0.45 };
      limb.edge = edge;
      if (u < STROKE.reachFrac) {
        // Reach: out with a cartoon overshoot.
        const r = u / STROKE.reachFrac;
        const out = easeOutBack(r);
        const far = STROKE.reach * limb.scale;
        limb.target = { x: lerp(edge.x, c.x + ox * far, out), y: lerp(edge.y, c.y + oy * far, out) };
        limb.env = smooth(clamp01(r / 0.25));
      } else {
        // Grip, then pull: the leader holds its spot in the world while the body surges on; the
        // limb is drawn back in and melts into the body.
        if (wasReaching || !limb.grip) {
          limb.grip = { ...limb.target };
          if (!reduced && Math.cos(limb.angle) > 0.3) c.vx += dir * STROKE.surge * this.walkAmt;
        }
        const t = (u - STROKE.reachFrac) / (1 - STROKE.reachFrac);
        const pull = smooth(clamp01((t - 0.25) / 0.75));
        limb.target = { x: lerp(limb.grip.x, edge.x, pull), y: lerp(limb.grip.y, edge.y, pull) };
        limb.env = 1 - smooth(clamp01((t - 0.55) / 0.45));
      }
      limb.path.push({ ...limb.target });
      if (limb.path.length > pathMax) limb.path.splice(0, limb.path.length - pathMax);
    }
  }

  /** This stroll's style: the one asked for, or a different one from the last, chosen by seed. */
  private pickStyle(): void {
    const was = this.gaitStyle;
    if (this.gaitForced) this.gaitStyle = this.gaitForced;
    else {
      const n = this.walkCount * 13 + Math.floor(this.time);
      const others = GAIT_STYLES.filter((k) => k !== was || this.walkAmt === 0);
      this.gaitStyle = others[Math.floor(hash01(n, this.seed ^ 0x9a17) * others.length)]!;
    }
    const [a, b] = STYLE.switchAfter;
    this.styleUntil = this.time + lerp(a, b, hash01(this.walkCount, this.seed ^ 0x51));
  }

  /** A dot's place in the body (local, before the lean) reshaped by the travelling styles, crossfaded. */
  private styleShape(lx: number, ly: number): { x: number; y: number } {
    const k = this.walkAmt;
    const a = this.styleAmt;
    const dir = this.moveDir.x >= 0 ? 1 : -1;
    let x = lx;
    let y = ly;
    if (a.roll > 0.001) {
      // Tumbling forward: the whole ball turns with the distance travelled (top over the front,
      // down and round the back), full to the middle; bright bands riding round it show the turn.
      const c = Math.cos(this.rollAngle);
      const sn = Math.sin(this.rollAngle);
      const w = a.roll * k;
      x = lerp(x, lx * c - ly * sn, w);
      y = lerp(y, lx * sn + ly * c, w);
    }
    if (a.hop > 0.001) {
      const h = this.hopPhase % 1;
      const sq = Math.cos(TAU * h); // 1 landed (squash) … −1 top of the hop (stretch)
      const w = a.hop * k;
      const hx = x * (1 + STYLE.hopSquash * sq);
      const hy = y * (1 - STYLE.hopSquash * sq) - STYLE.hopHeight * 4 * h * (1 - h) + 0.12 * Math.max(0, sq); // sits down a touch on landing
      x = lerp(x, hx, w);
      y = lerp(y, hy, w);
    }
    if (a.eel > 0.001) {
      const ex = x * STYLE.eelStretch;
      const back = clamp01((1 - (ex * dir) / STYLE.eelStretch) / 2); // 0 head … 1 tail
      const ey = y * STYLE.eelThin + STYLE.eelWave * (0.25 + back) * Math.sin(2.4 * ex * dir + this.time * STYLE.eelWaveSpeed);
      const w = a.eel * k;
      x = lerp(x, ex, w);
      y = lerp(y, ey, w);
    }
    if (a.inchworm > 0.001) {
      const st = Math.sin(TAU * this.inchPhase); // 1 stretched out … −1 bunched up
      const ix = x * (1 + STYLE.inchStretch * st) + dir * 0.25 * st;
      const iy = y * (1 - 0.2 * st) - STYLE.inchHump * Math.max(0, -st) * Math.max(0, 1 - x * x);
      const w = a.inchworm * k;
      x = lerp(x, ix, w);
      y = lerp(y, iy, w);
    }
    return { x, y };
  }

  /** Now and then a dot from the back is left behind, then let go to catch up (rolled on a 0.25 s grid). */
  private updateStragglers(swimming: boolean): void {
    for (const [id, st] of this.stragglers) if (this.time >= st.until) this.stragglers.delete(id);
    const tick = Math.floor(this.time * 4);
    if (!swimming || tick === this.straggleTick) return;
    this.straggleTick = tick;
    if (this.stragglers.size >= STROKE.stragglers || hash01(tick, this.seed ^ 0x5717) > 0.45) return;
    const c = this.center;
    const dir = this.moveDir.x >= 0 ? 1 : -1;
    const busy = new Set([...this.leaders, this.highlightId, this.ballId, ...this.limbDots.keys(), ...this.stragglers.keys()]);
    // From the back half of the body, where it is now.
    const back = this.particles.filter((p) => p.vis > 0.5 && !busy.has(p.id) && (p.x - c.x) * dir < -0.2);
    if (!back.length) return;
    const p = back[Math.floor(hash01(tick, this.seed ^ 0x2b) * back.length)]!;
    const [l0, l1] = STROKE.straggleLag;
    const [f0, f1] = STROKE.straggleFor;
    this.stragglers.set(p.id, { until: this.time + lerp(f0, f1, hash01(tick, 41)), lag: lerp(l0, l1, hash01(tick, 43)) });
  }

  /**
   * A new limb: a direction away from the limbs already out (mostly forward, now and then down
   * and back like a leg), a leader from that side of the body, and the dots nearest it as its school.
   */
  private newLimb(dir: number, period: number): Limb | null {
    const n = this.strokeCount++;
    const h = (k: number) => hash01(n * 7 + k, this.seed ^ 0x51a7);
    const size = Math.round(lerp(STROKE.schoolMin, STROKE.schoolMax, h(1)));
    const busy = new Set([...this.leaders, this.highlightId, this.ballId, ...this.ambient.map((a) => a.id), ...this.limbDots.keys()]);
    const free = this.particles.filter((p) => p.vis > 0.5 && !busy.has(p.id));
    if (free.length < size + 1) return null;
    // Three tries at a direction; keep the one farthest from the limbs already out.
    const taken = [...this.limbs.values()].map((l) => l.angle);
    let angle = 0;
    let best = -1;
    for (let k = 0; k < 3; k++) {
      const back = h(10 + k) < STROKE.backChance;
      const a = back ? (Math.PI / 2) * (1.25 + 0.4 * h(20 + k)) : (2 * h(30 + k) - 1) * STROKE.spread;
      const gap = taken.length ? Math.min(...taken.map((t) => Math.abs(t - a))) : 1;
      if (gap > best) {
        best = gap;
        angle = a;
      }
    }
    const c = this.center;
    const ox = Math.cos(angle) * dir;
    const oy = Math.sin(angle);
    // A leader from that side of the body where the dots are now (the ball turns); a different one each time.
    const score = (p: Particle) => (p.x - c.x) * ox + (p.y - c.y) * oy;
    const front = [...free].sort((a, b) => score(b) - score(a) || a.id - b.id).slice(0, 8);
    const lead = front[Math.floor(h(2) * front.length)]!;
    const school = free
      .filter((p) => p.id !== lead.id)
      .map((p) => ({ p, d: Math.hypot(p.x - lead.x, p.y - lead.y) + 0.15 * hash01(p.id + n * 977, this.seed) }))
      .sort((a, b) => a.d - b.d || a.p.id - b.p.id)
      .slice(0, size)
      .map((e) => e.p.id);
    this.limbDots.set(lead.id, [n, 0]);
    school.forEach((id, k) => this.limbDots.set(id, [n, k + 1]));
    // Places in the tentacle: the nearest dots near the tip, more of them towards the thick base,
    // each somewhere across its girth.
    const slots = school.map((_, k) => ({
      f: Math.min(1, ((k + 1) / school.length) ** 0.75),
      o: 2 * hash01(k * 31 + n, this.seed ^ 0x7e11) - 1,
    }));
    return {
      u: 0,
      dur: period * lerp(0.75, 1.3, h(3)),
      angle,
      scale: lerp(0.7, 1.2, h(4)),
      side: oy > 0.05 ? 1 : oy < -0.05 ? -1 : h(5) < 0.5 ? -1 : 1,
      phase: h(6) * TAU,
      leader: lead.id,
      followers: school,
      slots,
      grip: null,
      env: 0,
      target: { x: lead.x, y: lead.y },
      edge: { x: lead.x, y: lead.y },
      path: [{ x: lead.x, y: lead.y }],
    };
  }

  /** Update direction and leaders; returns 0..1 how strongly the body is travelling. */
  private updateChase(dt: number, reduced: boolean): number {
    const c = this.center;
    this.recordTrail(c.x, c.y);
    const speed = Math.hypot(c.vx, c.vy);
    if (speed > 0.05) {
      const k = Math.min(1, dt * 10);
      const dx = this.moveDir.x + (c.vx / speed - this.moveDir.x) * k;
      const dy = this.moveDir.y + (c.vy / speed - this.moveDir.y) * k;
      const m = Math.hypot(dx, dy) || 1;
      this.moveDir = { x: dx / m, y: dy / m };
    }
    const target = Math.min(1, Math.max(0, (speed - 0.25) / 1.5));
    this.moving += (target - this.moving) * Math.min(1, dt * (target > this.moving ? 12 : 3));
    // Pick one or two leaders at the front when a movement starts; release them when it settles.
    if (this.moving > 0.3 && this.leaders.length === 0 && this.particles.length > 4) {
      const d = this.moveDir;
      const front = [...this.particles]
        .filter((p) => p.vis > 0.5 && !this.limbDots.has(p.id))
        .sort((a, b) => b.hx * d.x + b.hy * d.y - (a.hx * d.x + a.hy * d.y) || a.id - b.id)
        .slice(0, 8);
      // Nothing visible to lead (all hidden, e.g. held inside a hand): no leaders this time.
      if (!front.length) return this.moving;
      const pick = Math.floor(hash01(Math.round(this.time * 120), this.seed) * front.length);
      this.leaders = [front[pick]!.id];
      if (!reduced && hash01(Math.round(this.time * 120) + 7, this.seed) < 0.6) {
        const second = front[(pick + 1 + (Math.round(this.time * 120) % 3)) % front.length]!;
        if (second.id !== this.leaders[0]) this.leaders.push(second.id);
      }
    } else if (this.moving < 0.05) {
      this.leaders = [];
    }
    return this.moving;
  }
  private rng: Rng;
  private readonly seed: number;
  private perf: Performance;
  private lastPose: Pose = NEUTRAL;
  private focusWorld: { x: number; y: number } | null = null;
  /** Where Mote is pointing (world units), how far the pointer is out, and its dots (id → place along the line). */
  private pointWorld: { x: number; y: number } | null = null;
  private pointAmt = 0;
  private pointCache: { key: string; ids: Map<number, number> } | null = null;
  private view = { w: 16, h: 10 };
  private accumulator = 0;
  private signCache: { text: string; assign: Map<number, Point>; hidden: Map<number, Point>; pitch: number } | null = null;
  /** Which dots form each face (assigned on first use, per body). */
  private faceAssign = new Map<FaceSymbol, Map<number, Point>>();
  private puffIds: number[] = [];
  /** Per-particle radial factor from the Spread control (indexed by id). */
  private spreadFactor: Float64Array = new Float64Array(0);
  private audio: AudioFeatures | null = null;
  private beats = 0;
  /** The utterance Mote is voicing right now; the body moves with it. */
  private voice: { track: VoiceTrack; start: number; nextOnset: number } | null = null;
  private vocal: VoiceFrame = NO_VOICE;
  private disposed = false;
  /** Owner dragging the body ('held', stiff) or a game steering it ('run'). World units. */
  private travel: { x: number; y: number; mode: 'held' | 'run' } | null = null;
  /** Thrown: ballistic flight until it settles or times out. */
  private flight: { until: number } | null = null;
  /** Where the body rests when nothing steers it: the view's centre unless a host moves it (wandering). World units. */
  private rest = { x: 0, y: 0 };
  /** Where words and symbols form (see setSignPlacement). */
  private signPlacement: 'center' | 'rest-right' = 'center';
  /** Swimming: on when the host strolls the body; how much (0..1); the stroke clock; the limbs. */
  private walkOn = false;
  private walkAmt = 0;
  private lastStrideAt = -Infinity;
  private nextLimbAt = 0;
  /** How it travels this stroll, and how much of each style shows (crossfading on a switch). */
  private gaitStyle: GaitStyle = 'crawl';
  private gaitForced: GaitStyle | null = null;
  private styleAmt: Record<GaitStyle, number> = { crawl: 0, roll: 0, hop: 0, eel: 0, inchworm: 0 };
  private styleUntil = 0;
  private walkCount = 0;
  private rollAngle = 0;
  private hopPhase = 0;
  private inchPhase = 0;
  /** Dots left behind while it swims: id → when they let go (sim s) and how far behind (s). */
  private stragglers = new Map<number, { until: number; lag: number }>();
  private straggleTick = -1;
  /** How fast the resting spot is moving (units/s, smoothed): the stroll's pace, not the body's own surges. */
  private restSpeed = 0;
  private restWas: number | null = null;
  private strokeCount = 0;
  /** The limbs out now, by their number. */
  private limbs = new Map<number, Limb>();
  /** Limb dots: id → [limb number, place in the limb (0 the leader, 1.. its school)]. */
  private limbDots = new Map<number, [number, number]>();
  /** The ball (one of Mote's own dots) for catch: a world point, or riding on top of the body. */
  private ball: { x: number; y: number } | 'carried' | null = null;
  private ballId = -1;
  /** The same dot as a toy (see setToy): wanted, where, and how far out it is (0..1). */
  private toyWant = false;
  private toyAt = { x: 0, y: 0 };
  private toyAmt = 0;
  /** Hourglass: the host's timer progress, and the dot roles for the current particle count. */
  private timerProgress = 0;
  private glass: { layout: HourglassLayout; frame: Map<number, number>; sand: Map<number, number>; stream: Map<number, number> } | null = null;

  /** The nest (nest.ts): wanted by the host; how far along laying it is (s); 0..1 still in it; its dots. */
  private nestWant = false;
  private nestStill = 0;
  private nestClock = 0;
  private nestHold = 0;
  /** Going to bed (circle, sink) rather than just sitting down in it. */
  private nestBed = false;
  /** How much it is sitting up awake in it (quiet mode), eased. */
  private nestSit = 0;
  /** How far it has sunk in, asleep, eased. */
  private nestDown = 0;
  private nestRoles: Map<number, NestSlot> | null = null;

  constructor(seed: number, tuning: MoteTuning = DEFAULT_TUNING) {
    this.seed = seed;
    this.tuning = { ...tuning };
    this.rng = createRng(seed).fork(2);
    this.perf = this.newPerformance({ requestId: 'init', kind: 'rest', intensity: 0, variant: 'sleep' });
    this.build();
  }

  // ── Embodiment contract ──────────────────────────────────────────────────

  perform(intent: ExpressionIntent): void {
    if (this.disposed) return;
    this.perf = this.newPerformance(intent);
    // The dot that found it stops where it is (it is drawn into the centre from there).
    const found = this.particles[this.perf.highlightId];
    this.foundAt = found ? { x: found.x - this.center.x, y: found.y - this.center.y } : null;
    if (intent.focus) this.setFocus(intent.focus);
  }

  cancel(requestId: string): void {
    if (this.perf.intent.requestId === requestId) {
      this.perf = this.newPerformance({ requestId: `${requestId}:cancelled`, kind: 'idle', intensity: 0.3 });
    }
  }

  setAudioFeatures(features: AudioFeatures | null): void {
    if (features?.beat) this.beats++;
    this.audio = features;
  }

  /** Move with a sound: puff on loudness, stretch up with pitch, shiver with fizz, kick on attacks. */
  vocalize(u: Utterance | null): void {
    this.voice = u && u.grains.length ? { track: voiceTrack(u), start: this.time + VOICE_LATENCY_S, nextOnset: 0 } : null;
    if (!this.voice) this.vocal = NO_VOICE;
  }

  /** Current vocal envelope (0 when silent); for tests and the Lab. */
  get vocalFrame(): VoiceFrame {
    return this.vocal;
  }

  // ── play (continuous input from the host, like audio features) ──────────

  /** Being dragged by the owner ('held') or steered by a game ('run'); null releases. */
  setTravel(t: (SurfacePoint & { mode: 'held' | 'run' }) | null): void {
    this.travel = t ? { ...this.toWorld(t), mode: t.mode } : null;
    if (t) this.flight = null;
  }

  /**
   * Where the body rests when nothing else steers it, as a surface point; null puts it back in
   * the middle. A host walks this point along slowly to make the body wander (the companion's
   * strolls): the centre follows on its usual spring, so the dots trail as it goes.
   */
  setRest(p: SurfacePoint | null): void {
    this.rest = p && Number.isFinite(p.x) && Number.isFinite(p.y) ? this.toWorld({ x: clamp01(p.x), y: clamp01(p.y) }) : { x: 0, y: 0 };
  }

  /**
   * Where words and symbols form: 'center' of the surface (the Habitat, the default), or 'rest-right':
   * right-aligned to the resting spot's right edge (the companion, so text sits under Mote's home at
   * the top right instead of the middle of the screen). Always kept inside the surface.
   */
  setSignPlacement(placement: 'center' | 'rest-right'): void {
    this.signPlacement = placement === 'rest-right' ? 'rest-right' : 'center';
  }

  /**
   * Put the body somewhere at once (a surface point; it may be just off the edge), shape and all, so
   * it travels in from there to its resting spot: the companion's summon arrives from the top right.
   */
  placeAt(p: SurfacePoint): void {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    const to = this.toWorld(p);
    const dx = to.x - this.center.x;
    const dy = to.y - this.center.y;
    this.center.x = to.x;
    this.center.y = to.y;
    this.center.vx = 0;
    this.center.vy = 0;
    for (const q of this.particles) {
      q.x += dx;
      q.y += dy;
      q.vx = 0;
      q.vy = 0;
      q.lag = 0;
    }
    this.flight = null;
    this.transit = null;
    this.trailHead = -1; // the path history starts again from here
  }

  /**
   * Leave for another device: gather, then stream off the screen past `edge` (a surface point on or
   * beyond it), perhaps holding a message. Takes `LEAVE_S`; afterwards nothing shows until `arriveFrom`
   * or `placeAt`. With reduced motion it fades instead.
   */
  leaveBy(edge: SurfacePoint, options: { note?: boolean } = {}): void {
    this.startTransit('out', edge, options.note ?? false);
  }

  /** Arrive from another device: stream in from past `edge` and gather at the resting spot. A note opens then. */
  arriveFrom(edge: SurfacePoint, options: { note?: boolean } = {}): void {
    this.startTransit('in', edge, options.note ?? false);
  }

  /** Off this screen at once, with nothing to see: it's on its way here from somewhere else. */
  vanish(): void {
    this.startTransit('out', { x: 0.5, y: -0.02 }, false);
    this.transit!.mode = 'gone';
    for (const p of this.particles) p.fade = 0;
  }

  /** Between devices: 'out' leaving, 'gone' not on this screen, 'in' arriving (or holding up a note). */
  get transitMode(): 'out' | 'gone' | 'in' | null {
    return this.transit?.mode ?? null;
  }

  /** 0..1: how much of the body is on this screen, for its light and shadow. */
  get presence(): number {
    const tr = this.transit;
    if (!tr) return 1;
    if (tr.mode === 'gone') return 0;
    const t = this.time - tr.start;
    return tr.mode === 'out' ? 1 - leaving(t, 0.5) : 1 - arriving(t, 0.5);
  }

  /** The dots holding a message (for tests). */
  get noteDots(): readonly number[] {
    return [...(this.transit?.note?.keys() ?? [])];
  }

  private startTransit(mode: 'out' | 'in', at: SurfacePoint, note: boolean): void {
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
    const c = this.center;
    if (mode === 'in') {
      Object.assign(c, { x: this.rest.x, y: this.rest.y, vx: 0, vy: 0 });
      this.trailHead = -1;
    }
    this.travel = null;
    this.flight = null;
    // A little beyond the screen's edge, so the last dots are out of sight.
    const w = this.toWorld(at);
    const d = Math.hypot(w.x - c.x, w.y - c.y) || 1;
    const edge = { x: w.x + ((w.x - c.x) / d) * 0.8, y: w.y + ((w.y - c.y) / d) * 0.8 };
    // Dots nearest the edge go first; the rest follow in a loose line. Coming in, the far side fills first.
    const rank = new Float64Array(this.particles.length);
    const ux = (edge.x - c.x) / (Math.hypot(edge.x - c.x, edge.y - c.y) || 1);
    const uy = (edge.y - c.y) / (Math.hypot(edge.x - c.x, edge.y - c.y) || 1);
    for (const p of this.particles) rank[p.id] = clamp01(0.5 - 0.4 * (p.hx * ux + p.hy * uy) + 0.2 * (hash01(p.id, 91) - 0.5));
    let held: Map<number, NoteSpot> | null = null;
    if (note) {
      const free = this.particles.filter((p) => p.id !== this.ballId && !this.puffIds.includes(p.id));
      held = nearestAssignment(free, noteLayout().map((s) => ({ ...s.shut, ...s }))) as unknown as Map<number, NoteSpot>;
    }
    this.transit = { mode, start: this.time, edge, rank, note: held };
    if (mode === 'in') {
      const calm = this.tuning.reducedMotion; // fades in where it rests
      for (const p of this.particles) Object.assign(p, { x: calm ? c.x + p.hx : edge.x, y: calm ? c.y + p.hy : edge.y, vx: 0, vy: 0, lag: 0, fade: 0 });
    }
  }

  /** A dot's place while leaving or arriving, given where it would otherwise be. */
  private transitSpot(id: number, x: number, y: number, reduced: boolean): { x: number; y: number; fade: number; note: number } {
    const tr = this.transit!;
    if (tr.mode === 'gone') return reduced ? { x, y, fade: 0, note: 0 } : { x: tr.edge.x, y: tr.edge.y, fade: 0, note: 0 };
    const c = this.center;
    const t = this.time - tr.start;
    const out = tr.mode === 'out';
    const spot = tr.note?.get(id);
    const rank = spot ? NOTE_RANK : tr.rank[id]!;
    let note = 0;
    if (spot) {
      note = out ? gathering(t) : noteHeld(t);
      const o = out ? 0 : noteOpen(t);
      x = lerp(x, c.x + lerp(spot.shut.x, spot.open.x, o), note);
      y = lerp(y, c.y - 1.4 + lerp(spot.shut.y, spot.open.y, o) - 0.3 * o, note);
    } else if (out && !reduced) {
      const k = 1 - 0.3 * gathering(t);
      x = c.x + (x - c.x) * k;
      y = c.y + (y - c.y) * k;
    }
    // Reduced motion: everything stays in its place and fades.
    if (reduced) return { x, y, fade: out ? 1 - smooth(clamp01(t / LEAVE_S)) : smooth(clamp01(t / ARRIVE_S)), note };
    const away = out ? leaving(t, rank) : arriving(t, rank);
    const dx = tr.edge.x - c.x;
    const dy = tr.edge.y - c.y;
    const d = Math.hypot(dx, dy) || 1;
    const wave = ribbon(away, rank, this.time);
    // The body's shape narrows into the ribbon: the note keeps its own.
    const home = spot ? { x: lerp(x, x + dx, away), y: lerp(y, y + dy, away) } : { x: lerp(x, tr.edge.x, away), y: lerp(y, tr.edge.y, away) };
    return { x: home.x + (-dy / d) * wave, y: home.y + (dx / d) * wave, fade: 1 - smooth(clamp01((away - 0.9) / 0.1)), note };
  }

  /**
   * Swimming along a surface (the companion's strolls): while its resting spot moves at a walking
   * pace, limbs take turns reaching ahead, each a leader dot with a school of dots streaming after
   * it. Off by default, and never with reduced motion, held, thrown or hurrying.
   */
  setWalking(on: boolean): void {
    this.walkOn = on;
  }

  /**
   * Whether this is a time for the nest: asleep, or quiet with nothing to do. The body lays it from its
   * own dots once it has come to rest, and gets up when it has something to perform or somewhere to go.
   */
  setNest(on: boolean): void {
    this.nestWant = on;
  }

  /** How far the nest is laid (0..1), for renderers, hosts and tests. */
  get nestAmount(): number {
    return this.nestRoles ? this.nestHold * clamp01(this.nestClock / LAY_S) : 0;
  }

  /** Lying down or getting up right now: worth drawing at the full rate. */
  get nestMoving(): boolean {
    return this.nestRoles !== null && ((this.nestHold > 0 && this.nestHold < 1) || (this.nestClock > 0 && this.nestClock < BED_S));
  }

  /** The dots the nest is made of (for renderers and tests). */
  get nestDots(): ReadonlySet<number> {
    return new Set(this.nestRoles?.keys() ?? []);
  }

  private updateNest(dt: number, reduced: boolean): void {
    const { kind, variant } = this.perf.intent;
    const asleep = kind === 'rest' && variant === 'sleep';
    const free = !this.transit && !this.travel && !this.flight && !this.formation && this.obj3dAmt < 0.01 && this.obj3dWant === 0 && this.markWant === 0 && !this.filing && !this.pointWorld;
    // Waking keeps the bowl until the shake, which sweeps it back up.
    const waking = kind === 'wake' && this.nestHold > 0 && this.time - this.perf.startedAt < WAKE_SHAKE * ((this.perf.intent.durationMs ?? 0) / 1000);
    const off = Math.hypot(this.center.x - this.rest.x, this.center.y - this.rest.y);
    const here = this.restSpeed < 0.15 && off < 1;
    const want = here && free && ((this.nestWant && (asleep || kind === 'idle')) || waking);
    this.nestStill = want ? this.nestStill + dt : 0;
    if (want && (this.nestHold > 0 || this.nestStill >= NEST_STILL_S)) {
      if (!this.nestRoles) {
        this.nestRoles = this.pickNest();
        this.nestClock = 0;
        this.nestBed = asleep && !reduced;
      }
      this.nestClock = Math.min(BED_S, this.nestClock + dt);
      this.nestHold = Math.min(1, this.nestHold + dt * 4);
    } else if (this.nestHold > 0) {
      this.nestHold = Math.max(0, this.nestHold - dt * (reduced ? 1.2 : 3));
      if (this.nestHold === 0) this.nestRoles = null;
    }
    // Asleep, it sinks in once the bowl is there to sink into.
    const down = want && asleep && this.nestRoles !== null && this.nestClock >= LAY_S ? 1 : 0;
    this.nestDown += (down - this.nestDown) * Math.min(1, dt * 3);
    if (down === 0 && this.nestDown < 0.002) this.nestDown = 0;
    const sit = want && this.nestRoles !== null && kind === 'idle' ? 1 : 0;
    this.nestSit += (sit - this.nestSit) * Math.min(1, dt * 3);
    if (sit === 0 && this.nestSit < 0.002) this.nestSit = 0;
  }

  /** The dots nearest each place, leaving the ones with other jobs (snore bubbles, the ball). */
  private pickNest(): Map<number, NestSlot> {
    const free = this.particles.filter((p) => p.id !== this.ballId && !this.puffIds.includes(p.id));
    return nearestAssignment(free, nestLayout(this.particles.length)) as Map<number, NestSlot>;
  }

  /** The pose, adjusted for lying down in the nest or sitting up in it. */
  private nestPose(pose: Pose): Pose {
    let out = pose;
    if (this.nestSit > 0) {
      const k = smooth(this.nestSit);
      out = { ...out, ox: out.ox * (1 - 0.8 * k), oy: lerp(out.oy, 0.05 + 0.2 * out.oy, k), sx: lerp(out.sx, 0.66, k), sy: lerp(out.sy, 0.62, k), tilt: out.tilt * (1 - 0.6 * k), jitter: out.jitter * (1 - k), stray: out.stray * (1 - k), liveliness: out.liveliness * (1 - 0.45 * k), brightness: out.brightness * (1 - 0.08 * k) };
    }
    if (this.nestDown > 0) out = { ...out, oy: out.oy + 0.2 * smooth(this.nestDown), sx: out.sx * (1 + 0.12 * smooth(this.nestDown)) };
    if (this.nestBed && this.nestRoles && this.nestClock < BED_S && this.perf.intent.kind === 'rest') {
      const m = bedMove(this.nestClock);
      out = { ...out, ox: out.ox + m.ox, oy: out.oy + m.oy, sx: out.sx * (1 + 0.5 * m.swell), sy: out.sy * (1 + m.swell) };
    }
    return out;
  }

  /** Always travel in one style (for review in the Lab or companion), or null to vary it. */
  setGaitStyle(style: GaitStyle | null): void {
    this.gaitForced = style && GAIT_STYLES.includes(style) ? style : null;
    // Takes effect at once (crossfading if it is on the move), not only at the next stroll.
    if (this.gaitForced) this.gaitStyle = this.gaitForced;
  }

  /** How much it is swimming (0..1), and each limb's reach (0..1) and leader (surface units); for tests and the Lab. */
  get gait(): { amount: number; style: GaitStyle; forced: boolean; limbs: Array<{ reach: number; leader: SurfacePoint; followers: SurfacePoint[] }> } {
    const at = (id: number) => {
      const p = this.particles[id]!;
      return { x: p.x / this.view.w + 0.5, y: p.y / this.view.h + 0.5 };
    };
    return {
      amount: this.walkAmt,
      style: this.gaitStyle,
      forced: this.gaitForced !== null,
      limbs: [...this.limbs.values()].map((l) => ({ reach: l.env, leader: at(l.leader), followers: l.followers.map(at) })),
    };
  }

  /**
   * A hand closing around it (0 open or away … 1 about to be a fist), from the host's hand
   * tracking. It huddles smaller and starts to turn as the fingers curl; the grasp itself
   * comes from the runtime (`touch` grasp).
   */
  setCupped(amount: number): void {
    this.cupWant = Number.isFinite(amount) ? clamp01(amount) : 0;
  }

  /** Thrown with a velocity in surface widths/heights per second. */
  fling(v: SurfacePoint): void {
    this.travel = null;
    const vx = Math.max(-20, Math.min(20, v.x)) * this.view.w;
    const vy = Math.max(-20, Math.min(20, v.y)) * this.view.h;
    const cap = 18;
    const k = Math.min(1, cap / (Math.hypot(vx, vy) || 1));
    this.center.vx = vx * k;
    this.center.vy = vy * k;
    this.flight = { until: this.time + FLIGHT_MAX_S };
  }

  /** The catch ball: a surface point, 'carried' on top of the body, or null (back in the body). */
  setBall(b: SurfacePoint | 'carried' | null): void {
    this.ball = b === null || b === 'carried' ? b : this.toWorld(b);
  }

  /**
   * The ball lying about, or being played with alone: a surface point, or null to take it back in. It gives
   * way to anything the body forms (signs, faces, figures), which may need the dot.
   */
  setToy(p: SurfacePoint | null): void {
    this.toyWant = p !== null;
    if (p) this.toyAt = this.toWorld(p);
  }

  /** 0..1: how much its dot is a ball now, for renderers. */
  get ballAmount(): number {
    return this.ball ? 1 : smooth(this.toyAmt);
  }

  /** Where the body rests when nothing steers it (world units). */
  get restingAt(): { x: number; y: number } {
    return { ...this.rest };
  }

  /** The tuner's needle dot (for renderers and tests), or -1. */
  get needleParticle(): number {
    return this.tuner && this.perf.intent.kind === 'tune' ? this.ballId : -1;
  }

  /** The tuner reading the needle shows (for renderers: its colour), or null. */
  get tunerReading(): { cents: number; inTune: boolean } | null {
    return this.tuner && this.perf.intent.kind === 'tune' ? { cents: this.tuner.cents, inTune: this.tuner.inTune } : null;
  }

  /** The dots forming the tuner's tick scale (for tests), empty when not tuning. */
  get tickParticles(): number[] {
    return this.tickRoles ? [...this.tickRoles.keys()] : [];
  }

  /** The particle playing the ball (for renderers and tests), or -1. */
  get ballParticle(): number {
    return this.ball || this.toyAmt > 0.01 ? this.ballId : -1;
  }

  private tuner: { label: string; cents: number; inTune: boolean } | null = null;
  /** Tick dots of the tuner's scale, keyed by particle, for the sign they were taken from. */
  private tickRoles: Map<number, { cents: number; dy: number }> | null = null;
  private tickSign = '';
  /** Chill music's orbiting dots (the outermost share), built lazily per body. */
  private orbitIds: Set<number> | null = null;

  // ── guest formations: another character borrowing these dots ─────────────
  private formation: Formation | null = null;
  private formationRoles: Map<number, FormationSlot> | null = null;
  /** Smoothed loudness the figure shows, the host's latest level, and a decaying kick from pulses. */
  private formationLevel = 0;
  private formationTarget = 0;
  private formationKick = 0;
  private formationAmt = 0;

  /** The figure a guest character forms while it fronts (null = none). Plain data; see core Formation. */
  setFormation(f: Formation | null): void {
    if (f !== this.formation) this.formationRoles = null;
    this.formation = f;
  }

  /** A momentary burst of activity (0..1) that decays on its own. */
  pulseFormation(level = 1): void {
    this.formationKick = Math.max(this.formationKick, Math.min(1, Math.max(0, level)));
  }

  /** The guest's continuous activity, e.g. speech loudness (0..1), set every frame by the host. */
  setFormationLevel(level: number): void {
    this.formationTarget = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  }

  /** The loudness the figure is showing now (0..1), for renderers. */
  get formationVoice(): number {
    return this.formation ? this.formationLevel : 0;
  }

  /** How far the dots have handed over to the guest (0..1), for renderers. */
  get formationAmount(): number {
    return this.formation ? this.formationAmt : 0;
  }

  /** The guest colour of a dot (for renderers), or null. */
  formationColor(id: number): readonly [number, number, number] | null {
    return this.formation && this.formationAmt > 0.01 ? (this.formationRoles?.get(id)?.rgb ?? null) : null;
  }

  /** The guest's background light, for renderers. */
  /** Radius (body units) at the centre the guest's light leaves unlit (0 = none). */
  get formationHole(): number {
    return this.formation && this.formationAmt > 0.01 ? (this.formation.hole ?? 0) : 0;
  }

  get formationGlow(): readonly [number, number, number] | null {
    return this.formation && this.formationAmt > 0.01 ? this.formation.glow : null;
  }

  private faceSpots(id: FaceSymbol): Map<number, Point> {
    let m = this.faceAssign.get(id);
    if (!m) {
      m = nearestAssignment(this.particles, FACES[id]);
      this.faceAssign.set(id, m);
    }
    return m;
  }

  private formationSlots(): Map<number, FormationSlot> | null {
    if (!this.formation) return null;
    if (this.formationRoles) return this.formationRoles;
    const slots = this.formation.slots(this.particles.length).slice(0, this.particles.length);
    // Ring dots (dim, outermost) go to the particles nearest them; the centre is filled from what's left.
    this.formationRoles = nearestAssignment(this.particles, slots) as Map<number, FormationSlot>;
    return this.formationRoles;
  }

  // ── tint: the dots take on someone else's colours (a brand Mote is thinking about) ──
  private tintColors: { rgb: readonly [number, number, number]; weight: number }[] = [];
  private tintWant = 0;
  private tintAmt = 0;
  private tintFrom = { x: 0, y: 0 };
  private tintStart = 0;

  /** How far one dot has taken on the tint: the colour spreads outward from where the answer is. */
  tintAmountOf(id: number): number {
    const p = this.particles[id];
    if (!p || !this.tintColors.length) return 0;
    const d = Math.hypot(p.hx - this.tintFrom.x, p.hy - this.tintFrom.y);
    const front = (this.time - this.tintStart) * TINT_SPREAD;
    return this.tintAmt * smooth(clamp01((front - d) / TINT_EDGE + 1));
  }

  /**
   * Colour the dots in a scheme (each dot takes one colour, by weight), or null to fade back to
   * Mote's own. Colour only: the body, its shape and motion stay Mote's.
   */
  setTint(colors: readonly { rgb: readonly [number, number, number]; weight: number }[] | null, origin = -1): void {
    if (colors && colors.length && this.tintWant === 0) {
      // A new tint spreads out from the dot holding the answer (or the centre).
      const o = this.particles[origin >= 0 ? origin : this.highlightId];
      this.tintFrom = o ? { x: o.hx, y: o.hy } : { x: 0, y: 0 };
      this.tintStart = this.time;
    }
    const list = (colors ?? []).filter((c) => c.weight > 0 && c.rgb.every((v) => Number.isFinite(v)));
    if (list.length) this.tintColors = list.map((c) => ({ rgb: c.rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))) as unknown as readonly [number, number, number], weight: c.weight }));
    this.tintWant = list.length ? 1 : 0;
  }

  // ── mark: the dots form a coloured figure (a brand's logo), keeping their own motion ──
  private markDots: readonly { x: number; y: number; rgb: readonly [number, number, number] }[] | null = null;
  private markRoles: Map<number, { x: number; y: number; rgb: readonly [number, number, number] }> | null = null;
  private markWant = 0;
  private markAmt = 0;
  /** When the mark may start forming (after the colour has spread). */
  private markAt = 0;

  /**
   * Form a coloured figure from Mote's own dots (body units around the centre), or null to
   * return to the body. Dots the figure doesn't need step aside and fade; none appear or vanish
   * outright. Plain data in: the body doesn't know what the figure is.
   */
  setMark(dots: readonly { x: number; y: number; rgb: readonly [number, number, number] }[] | null, delayS = 0): void {
    this.markAt = this.time + Math.max(0, delayS);
    const list = (dots ?? []).filter((d) => Number.isFinite(d.x) && Number.isFinite(d.y)).slice(0, this.particles.length);
    if (list.length) {
      this.markDots = list;
      this.markRoles = null;
    }
    this.markWant = list.length ? 1 : 0;
  }

  /** How far the dots have formed the mark (0..1), for renderers and tests. */
  get markAmount(): number {
    return this.markDots ? this.markAmt : 0;
  }

  /** A dot's colour in the mark, or null (not part of it, or no mark). */
  markColor(id: number): readonly [number, number, number] | null {
    return this.markDots && this.markAmt > 0.005 ? (this.markSlots().get(id)?.rgb ?? null) : null;
  }

  private markSlots(): Map<number, { x: number; y: number; rgb: readonly [number, number, number] }> {
    if (this.markRoles) return this.markRoles;
    this.markRoles = this.markDots ? (nearestAssignment(this.particles, [...this.markDots] as Point[]) as Map<number, { x: number; y: number; rgb: readonly [number, number, number] }>) : new Map();
    return this.markRoles;
  }

  // ── a 3D object: the dots take its shape and it turns slowly (docs/DISPLAYS.md) ──
  private obj3d: readonly Point3[] | null = null;
  private obj3dRoles: Map<number, Point3> | null = null;
  private obj3dEdges: [number, number][] | null = null;
  private obj3dOutline: readonly OutlineEdge[] = [];
  /** The object's current turn (cos, sin), for the outline. */
  private objRot = { cos: 1, sin: 0 };
  private obj3dWant = 0;
  private obj3dAmt = 0;
  private obj3dTurn = 0;
  /** Detail layer on a 3D object: beads along its lines and the occasional pulse (renderer only). */
  object3DDetail = true;
  /** The shape Mote takes while searching its own notes (the brain), or null to search as itself. */
  private searchForm: readonly Point3[] | null = null;
  /** The search form is showing because of a search (not because it was asked for). */
  private formShowing = false;
  /** Each dot's place on the 3D object this step, from the centre (finders hop between these). */
  private objPlace = new Map<number, { x: number; y: number }>();

  /**
   * The shape to take while searching its own notes: finders hop through it, and it dissolves as
   * the answer is drawn into Mote's centre. Plain data in, like setObject3D; null turns it off.
   */
  setSearchForm(points: readonly Point3[] | null): void {
    this.searchForm = points && points.length ? points.slice(0, this.particles.length) : null;
  }

  /** How busy the 3D object is: 1 while finders search through it (the detail layer fires more). */
  get object3DBusy(): number {
    if (!this.formShowing) return 0;
    const f = this.filing;
    if (f) {
      // Filing: signals burst out along the folds as the note settles in.
      const t = this.time - f.start;
      return t < FILE_SETTLE ? 0.25 : clamp01(1 - (t - FILE_SETTLE) / (FILE_RELEASE - FILE_SETTLE));
    }
    return clamp01(this.lastPose.finders) * (1 - clamp01(this.lastPose.gather));
  }

  // ── filing a saved note into the brain ──
  private fileQueue: { id: number; at: number }[] = [];
  private filing: { id: number; start: number; landed?: boolean } | null = null;
  private filedN = 0;

  /** How many saved notes have landed in place (or rippled, if no quiet moment came): for the "filed" sound. */
  get filedCount(): number {
    return this.filedN;
  }

  /**
   * A note was saved: file its dot (the one that will light up when it's found again) into the
   * search form, then let go. Waits for a quiet moment; without a search form it is a ripple.
   */
  fileAway(dotId: number): void {
    if (!this.particles[dotId]) return;
    if (!this.searchForm) {
      this.filedN++;
      return this.ripple(dotId);
    }
    this.fileQueue = [...this.fileQueue.filter((q) => q.id !== dotId), { id: dotId, at: this.time }].slice(-3);
  }

  /** The dot being filed into the brain right now, and how far (0..1, glowing while it travels), or null. */
  get filingDot(): { id: number; amount: number } | null {
    const f = this.filing;
    if (!f) return null;
    const t = this.time - f.start;
    const amount = clamp01(t / FILE_ARRIVE) * (1 - clamp01((t - FILE_SETTLE) / (FILE_RELEASE - FILE_SETTLE)));
    return amount > 0.01 ? { id: f.id, amount } : null;
  }

  /** For a dot that isn't on the brain (a spare): the brain dot nearest its home, to settle beside. */
  private fileHome(id: number): number {
    const p = this.particles[id]!;
    let best = id;
    let bestD = Infinity;
    for (const [j] of this.objPlace) {
      const q = this.particles[j]!;
      const d = (q.hx - p.hx) ** 2 + (q.hy - p.hy) ** 2 + (q.hz - p.hz) ** 2;
      if (j !== id && d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  private stepFiling(): void {
    if (this.filing && !this.filing.landed && this.time - this.filing.start >= FILE_ARRIVE) {
      this.filing.landed = true;
      this.filedN++;
    }
    if (this.filing && this.time - this.filing.start > FILE_RELEASE + 0.2) this.filing = null;
    if (this.filing || !this.fileQueue.length) return;
    // Never found a quiet moment (asleep, busy): the save still shows, as a ripple.
    for (const q of this.fileQueue) {
      if (this.time - q.at >= FILE_WAIT) {
        this.ripple(q.id);
        this.filedN++;
      }
    }
    this.fileQueue = this.fileQueue.filter((q) => this.time - q.at < FILE_WAIT);
    const lp = this.lastPose;
    const quiet = this.perf.intent.kind === 'idle' && this.markAmt < 0.05 && lp.sign < 0.05 && lp.finders < 0.05 && this.obj3dWant === 0;
    if (!quiet || !this.fileQueue.length) return;
    const next = this.fileQueue.shift()!;
    this.filing = { id: next.id, start: this.time };
  }

  /**
   * Become a slowly turning 3D object made of Mote's own dots (body units around the centre,
   * y up, z toward the viewer), or null to return to the body. Spare dots tuck in and fade.
   * Plain data in: the body doesn't know what the object is.
   */
  setObject3D(points: readonly Point3[] | null, outline: readonly OutlineEdge[] = []): void {
    const list = (points ?? []).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z)).slice(0, this.particles.length);
    if (list.length) {
      this.obj3dOutline = outline;
      if (this.obj3dAmt < 0.01) this.obj3dTurn = OBJ3D_START; // forms showing its most telling side
      this.obj3d = list;
      this.obj3dRoles = null;
      this.obj3dEdges = null;
    }
    this.obj3dWant = list.length ? 1 : 0;
  }

  /** How far the dots have become the 3D object (0..1), for renderers and tests. */
  get object3DAmount(): number {
    return this.obj3d ? this.obj3dAmt : 0;
  }

  /**
   * The object's own lines, as pairs of dot ids: each point joins its two nearest neighbours (in
   * 3D) from the same line group, so a fold reads as one continuous ridge while it turns.
   */
  object3DEdges(): readonly [number, number][] {
    if (!this.obj3d || this.obj3dAmt < 0.005) return [];
    if (this.obj3dEdges) return this.obj3dEdges;
    const slots = [...this.obj3dSlots()].filter(([, q]) => q.line !== undefined);
    const seen = new Set<string>();
    const edges: [number, number][] = [];
    for (const [id, q] of slots) {
      const near = slots
        .filter(([j, r]) => j !== id && r.line === q.line)
        .map(([j, r]) => [j, (r.x - q.x) ** 2 + (r.y - q.y) ** 2 + (r.z - q.z) ** 2] as const)
        .filter(([, d]) => d < OBJ3D_EDGE_MAX ** 2)
        .sort((a, b) => a[1] - b[1])
        .slice(0, 2);
      for (const [j] of near) {
        const key = id < j ? `${id}-${j}` : `${j}-${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push([id, j]);
      }
    }
    this.obj3dEdges = edges;
    return edges;
  }

  /**
   * The outline of the object's smooth sides as it is turned right now: the smooth edges with one
   * face toward the viewer and the other away, projected like the dots (world units), with depth.
   * Light only (the renderer draws it); no dots move for it.
   */
  object3DOutline(): { x1: number; y1: number; x2: number; y2: number; depth: number }[] {
    if (!this.obj3d || this.obj3dAmt < 0.01 || !this.obj3dOutline.length || this.obj3d === this.searchForm) return [];
    const { cos, sin } = this.objRot;
    const c = this.center;
    // Rotate about the vertical axis, tip toward the viewer: the same as the dots.
    const turn = (x: number, y: number, z: number) => {
      const x1 = x * cos + z * sin;
      const z1 = -x * sin + z * cos;
      return { x: x1, y: y * OBJ3D_TIP_COS - z1 * OBJ3D_TIP_SIN, z: y * OBJ3D_TIP_SIN + z1 * OBJ3D_TIP_COS };
    };
    const place = (x: number, y: number, z: number) => {
      const t = turn(x, y, z);
      const persp = 1 / (1 - 0.18 * t.z);
      return { x: c.x + t.x * OBJ3D_SCALE * persp, y: c.y - t.y * OBJ3D_SCALE * persp, z: t.z };
    };
    const out: { x1: number; y1: number; x2: number; y2: number; depth: number }[] = [];
    for (const e of this.obj3dOutline) {
      const n1 = turn(e[6]!, e[7]!, e[8]!).z;
      const n2 = turn(e[9]!, e[10]!, e[11]!).z;
      if (n1 * n2 >= 0) continue; // both faces the same way: not on the outline
      const a = place(e[0]!, e[1]!, e[2]!);
      const b = place(e[3]!, e[4]!, e[5]!);
      out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, depth: Math.max(-1, Math.min(1, (a.z + b.z) / 2)) });
    }
    return out;
  }

  /** Each dot takes the object point nearest its own place in the resting ball, so the change reads as one body reshaping. */
  private obj3dSlots(): Map<number, Point3> {
    if (this.obj3dRoles) return this.obj3dRoles;
    const roles = new Map<number, Point3>();
    if (this.obj3d) {
      const free = new Set(this.particles.map((p) => p.id));
      for (const q of this.obj3d) {
        let bestId = -1;
        let bestD = Infinity;
        for (const id of free) {
          const p = this.particles[id]!;
          // Home y is down on screen; the object's y is up.
          const d = (p.hx - q.x) ** 2 + (p.hy + q.y) ** 2 + (p.hz - q.z) ** 2;
          if (d < bestD) {
            bestD = d;
            bestId = id;
          }
        }
        if (bestId < 0) break;
        free.delete(bestId);
        roles.set(bestId, q);
      }
    }
    this.obj3dRoles = roles;
    return roles;
  }

  // ── thinking through itself: the search wave, feelers reaching out, ripples ──
  private waveStart = 0;
  private waveWas = 0;
  private ripples: { id: number; start: number }[] = [];
  private reachIds: number[] = [];
  private reachSeenAt = -Infinity;
  private finderIds: number[] = [];
  private finderSeenAt = -Infinity;
  private findersStart = 0;
  private findersWas = 0;
  /** Each finder's current hop: where it left from, the dot it is heading to, and which hop it is. */
  private finderHops: { fromId: number; toId: number; n: number }[] = [];
  /** Where the dot that found it was (from the centre) when it stopped, so it holds there. */
  private foundAt: { x: number; y: number } | null = null;

  /**
   * A ripple of light from one dot outward along the body: knowledge settling in (a note saved).
   * Purely visual and deterministic; Mote's dots stay the same dots.
   */
  ripple(fromId: number): void {
    if (!this.particles[fromId]) return;
    this.ripples = [...this.ripples.filter((r) => this.time - r.start < RIPPLE_LIFE), { id: fromId, start: this.time }].slice(-3);
  }

  /** The dot that holds a piece of knowledge (a note or source id): stable for this body. */
  knowledgeDot(ref: string): number {
    return this.particles.length ? this.nearCentre(hash(ref), 0.75) : -1;
  }

  /** How far the feelers are reaching out (0..1), for renderers. */
  get reachAmount(): number {
    return this.lastPose.reach;
  }

  /** Feeler dots reaching out right now (for renderers and tests). */
  get reaching(): number[] {
    return this.lastPose.reach > 0.05 ? this.reachIds : [];
  }

  /** How far the finders are out searching (0..1), for renderers. */
  get findersAmount(): number {
    return this.lastPose.finders;
  }

  /** Finder dots searching through the body right now (for renderers and tests). */
  get finding(): number[] {
    return this.lastPose.finders > 0.05 ? this.finderIds : [];
  }

  /** How far the dots have taken on the tint (0..1), for renderers. */
  get tintAmount(): number {
    return this.tintColors.length ? this.tintAmt : 0;
  }

  /** The tint's main colour (the largest share), or null. */
  get tintLead(): readonly [number, number, number] | null {
    if (!this.tintColors.length || this.tintAmt < 0.005) return null;
    return this.tintColors.reduce((a, c) => (c.weight > a.weight ? c : a)).rgb;
  }

  /** The tint colour of a dot (stable per dot), or null. */
  tintColor(id: number): readonly [number, number, number] | null {
    if (!this.tintColors.length || this.tintAmt < 0.005) return null;
    const total = this.tintColors.reduce((s, c) => s + c.weight, 0);
    let h = hash01(id, 0x7b1d) * total;
    for (const c of this.tintColors) {
      if ((h -= c.weight) < 0) return c.rgb;
    }
    return this.tintColors[this.tintColors.length - 1]!.rgb;
  }

  /** The tuner's current note (from the host's pitch tracking), or null when nothing is heard. */
  setTuner(t: { label: string; cents: number; inTune: boolean } | null): void {
    this.tuner = t;
  }

  /** Focus-session progress (0 = just started, 1 = done), from the host's clock. */
  setTimerProgress(p: number): void {
    this.timerProgress = Math.min(1, Math.max(0, p));
  }

  /** Is a surface point on the body? (Pointer gestures on Mote: pet, tickle, pick up.) */
  hitTest(pt: SurfacePoint): boolean {
    const w = this.toWorld(pt);
    const r = lerp(0.9, 1.35, this.tuning.spread) * 1.1 * Math.max(this.lastPose.sx, this.lastPose.sy, 1);
    return Math.hypot(w.x - this.center.x, w.y - this.center.y) <= r;
  }

  /** Pixels per body unit set by the host, or null for the default (`unitPx` of the surface). */
  get fixedUnitPx(): number | null {
    return this.fixedUnit;
  }

  /** The body's centre on the surface (normalized). */
  get surfaceCenter(): SurfacePoint {
    return { x: this.center.x / this.view.w + 0.5, y: this.center.y / this.view.h + 0.5 };
  }

  /** Surface size in body units (width, height). Games use it to share the body's scale. */
  get viewUnits(): { w: number; h: number } {
    return { ...this.view };
  }

  private toWorld(p: SurfacePoint): { x: number; y: number } {
    return { x: (p.x - 0.5) * this.view.w, y: (p.y - 0.5) * this.view.h };
  }

  /**
   * Point at a spot on the surface (normalized, like focus), or null to stop: a dotted line of dots
   * stretches from the body's edge toward it with a pulse running along it, and the body leans
   * that way. Its dots come from those the current sign tucks away, so a sign stays whole. Not
   * while it is a 3D object or a guest's figure.
   */
  pointAt(at: FocusPoint | null): void {
    this.pointWorld = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: (Math.max(0, Math.min(1, at.x)) - 0.5) * this.view.w, y: (Math.max(0, Math.min(1, at.y)) - 0.5) * this.view.h } : null;
  }

  /** How far the pointer is out (0..1), for renderers and tests. */
  get pointing(): number {
    return this.pointAmt;
  }

  /** The pointer's dots, ordered from the body out to the tip (for tests). */
  get pointerDots(): number[] {
    return [...(this.pointCache?.ids ?? new Map<number, number>()).entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
  }

  private pointerIds(c: { x: number; y: number }, sign: { hidden: Map<number, Point> } | null): { ids: Map<number, number>; dir: { x: number; y: number }; dist: number } | null {
    if (!this.pointWorld) return null;
    const dx = this.pointWorld.x - c.x;
    const dy = this.pointWorld.y - c.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.2) return null; // it's right here: nothing to point across
    const dir = { x: dx / dist, y: dy / dist };
    const key = `${this.signCache?.text ?? ''}|${Math.round(dir.x * 10)},${Math.round(dir.y * 10)}`;
    if (this.pointCache?.key !== key) {
      const skip = new Set([this.ballId, this.highlightId, this.filing?.id ?? -1]);
      const pool = (sign ? [...sign.hidden.keys()].map((id) => this.particles[id]!) : this.particles).filter((p) => !skip.has(p.id));
      const chosen = [...pool].sort((a, b) => b.hx * dir.x + b.hy * dir.y - (a.hx * dir.x + a.hy * dir.y) || a.id - b.id).slice(0, POINT_DOTS);
      // Nearest the edge go first; the most forward dot is the tip.
      chosen.sort((a, b) => a.hx * dir.x + a.hy * dir.y - (b.hx * dir.x + b.hy * dir.y) || a.id - b.id);
      this.pointCache = { key, ids: new Map(chosen.map((p, k) => [p.id, k])) };
    }
    return { ids: this.pointCache.ids, dir, dist };
  }

  setFocus(focus: FocusPoint | null): void {
    this.focusWorld = focus ? { x: (focus.x - 0.5) * this.view.w, y: (focus.y - 0.5) * this.view.h } : null;
  }

  dispose(): void {
    this.disposed = true;
    this.particles = [];
  }

  // ── configuration ────────────────────────────────────────────────────────

  /**
   * `fixedUnit` (px per body unit) keeps Mote's size when a host makes its canvas much taller than
   * usual (the companion while perching: the whole screen instead of the top strip). Renderers use it too.
   */
  setViewport(widthPx: number, heightPx: number, fixedUnit?: number): void {
    this.fixedUnit = fixedUnit && fixedUnit > 0 ? fixedUnit : null;
    const u = this.fixedUnit ?? unitPx(widthPx, heightPx);
    this.view = { w: widthPx / u, h: heightPx / u };
    this.signCache = null;
  }

  setTuning(next: MoteTuning): void {
    const rebuild = Math.round(next.density) !== this.particles.length;
    const respread = next.spread !== this.tuning.spread;
    this.tuning = { ...next };
    if (rebuild) this.build();
    else if (respread) this.computeSpread();
  }

  getTuning(): MoteTuning {
    return { ...this.tuning };
  }

  currentIntent(): ExpressionIntent {
    return this.perf.intent;
  }

  // ── simulation ───────────────────────────────────────────────────────────

  /** Advance by a real frame delta; uses fixed substeps and clamps long gaps. */
  step(dtMs: number): void {
    if (this.disposed) return;
    this.accumulator += Math.min(Math.max(dtMs, 0) / 1000, MAX_FRAME_S);
    while (this.accumulator >= FIXED_DT) {
      this.substep(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
  }

  /** Largest particle speed (world units/s); used by reduced-motion tests. */
  maxSpeed(): number {
    let m = 0;
    for (const p of this.particles) m = Math.max(m, Math.hypot(p.vx, p.vy));
    return m;
  }

  private substep(dt: number): void {
    this.time += dt;
    const tune = this.tuning;
    const reduced = tune.reducedMotion;
    // A mark (a brand's logo in Mote's dots) takes the place of any sign while it shows.
    const markWant = this.markWant > 0 && this.time < this.markAt ? 0 : this.markWant;
    this.markAmt += (markWant - this.markAmt) * Math.min(1, dt * (markWant > this.markAmt ? 2.8 : 2.2));
    // Searching its own notes: take the search form while the finders look, and let it go as
    // the answer is drawn into the centre. Searching outside (feelers) keeps Mote as itself.
    const lp = this.lastPose;
    this.stepFiling();
    const filingWant = this.filing !== null && this.time - this.filing.start < FILE_SETTLE + 0.25;
    if (this.filing && this.time - this.filing.start > FILE_SETTLE - 0.05 && this.time - this.filing.start < FILE_SETTLE) {
      if (!this.ripples.some((r) => r.id === this.filing!.id && this.time - r.start < RIPPLE_LIFE)) this.ripple(this.filing.id);
    }
    const formWant = this.searchForm !== null && this.obj3dWant === 0 && ((lp.finders > 0.05 && lp.highlightPull < 0.15 && this.perf.intent.kind !== 'idle') || filingWant);
    if (formWant && !this.formShowing && (this.obj3d === null || this.obj3d === this.searchForm)) {
      if (this.obj3dAmt < 0.01) this.obj3dTurn = OBJ3D_START;
      this.obj3d = this.searchForm;
      this.obj3dRoles = null;
      this.obj3dEdges = null;
      this.formShowing = true;
    } else if (!formWant && this.formShowing && this.obj3dWant > 0) this.formShowing = false; // asked for outright: it stays
    const objWant = Math.max(this.obj3dWant, formWant && this.formShowing ? 1 : 0);
    // The search form comes in quickly, so even a short search shows it.
    this.obj3dAmt += (objWant - this.obj3dAmt) * Math.min(1, dt * (objWant > this.obj3dAmt ? (this.formShowing ? 3.2 : 1.8) : this.formShowing ? 3 : 2.2));
    if (objWant === 0 && this.obj3dAmt < 0.002) {
      this.obj3dAmt = 0;
      this.obj3d = null;
      this.obj3dRoles = null;
      this.obj3dEdges = null;
      this.formShowing = false;
    }
    if (this.markWant === 0 && this.markAmt < 0.002) {
      this.markAmt = 0;
      this.markDots = null;
      this.markRoles = null;
    }
    this.updateNest(dt, reduced);
    const raw = this.nestPose(this.currentPose());
    // A mark on its way (or showing) takes the place of any sign from the start, so the dots
    // never begin a caption only to abandon it for the logo (that read as a flash). Until the
    // mark has formed, a little of the discovery dim is held, so the light glides into the logo
    // instead of surging past it.
    const markHold = this.markWant > 0 ? 1 : this.markAmt;
    const pose =
      markHold > 0.001
        ? { ...raw, sign: raw.sign * (1 - markHold), dim: this.markWant > 0 ? Math.max(raw.dim, 0.35 * (1 - this.markAmt)) : raw.dim }
        : raw;
    this.lastPose = pose;
    // The search wave starts from the centre whenever it begins (not mid-way through a cycle).
    if (pose.wave > 0.01 && this.waveWas <= 0.01) this.waveStart = this.time;
    this.waveWas = pose.wave;
    if (pose.reach > 0.01) {
      if (!this.reachIds.length || this.time - this.reachSeenAt > 2) this.reachIds = this.pickReachers();
      this.reachSeenAt = this.time;
    }
    if (pose.finders > 0.01) {
      if (this.findersWas <= 0.01 && (!this.finderIds.length || this.time - this.finderSeenAt > 2)) {
        this.finderIds = this.pickFinders();
        this.findersStart = this.time;
        this.finderHops = [];
      }
      this.finderSeenAt = this.time;
    }
    this.findersWas = pose.finders;
    this.ripples = this.ripples.filter((r) => this.time - r.start < RIPPLE_LIFE);
    let onset = false;
    if (this.voice) {
      const ms = (this.time - this.voice.start) * 1000;
      this.vocal = sampleTrack(this.voice.track, ms);
      const ons = this.voice.track.onsets;
      while (this.voice.nextOnset < ons.length && ons[this.voice.nextOnset]! <= ms) {
        onset = true;
        this.voice.nextOnset++;
      }
      if (ms > this.voice.track.durationMs + 80) this.vocalize(null);
    }
    const vf = this.vocal;
    const vm = reduced ? 0.2 : 1;
    const vScale = 1 + 0.14 * vf.level * vm;
    const vSx = 1 - 0.06 * vf.pitch * vf.level * vm;
    const vSy = 1 + 0.12 * vf.pitch * vf.level * vm;
    const vFizz = reduced ? 0 : vf.fizz * vf.level;

    // Center of mass: a spring toward the pose offset. Inertia lowers its frequency.
    const motionScale = reduced ? 0.25 : 1;
    const wc = lerp(11, 3.2, tune.inertia) * (reduced ? 0.8 : 1);
    const zc = reduced ? 1 : lerp(0.9, 0.42, tune.elasticity);
    let tx = pose.ox * motionScale;
    // A high note lifts the body a little; a low one settles it.
    let ty = pose.oy * motionScale - 0.22 * vf.pitch * vf.level * vm;
    const c = this.center;
    if (this.pointWorld && this.pointAmt > 0.002) {
      // Leaning a little toward what it points at.
      const dx = this.pointWorld.x - c.x;
      const dy = this.pointWorld.y - c.y;
      const d = Math.hypot(dx, dy) || 1;
      tx += (dx / d) * 0.18 * smooth(this.pointAmt) * motionScale;
      ty += (dy / d) * 0.1 * smooth(this.pointAmt) * motionScale;
    }
    if (this.flight) {
      // Thrown: ballistic, bouncing off the floor and the walls, then the spring takes it home.
      c.vy += GRAVITY * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      const wall = this.view.w / 2 - 1;
      const ceil = -this.view.h / 2 + 1;
      if (c.x < -wall || c.x > wall) {
        c.x = Math.max(-wall, Math.min(wall, c.x));
        c.vx *= -0.55;
      }
      if (c.y < ceil) {
        c.y = ceil;
        c.vy = Math.abs(c.vy) * 0.4;
      }
      if (c.y > FLOOR_Y) {
        c.y = FLOOR_Y;
        c.vy = -Math.abs(c.vy) * 0.45;
        c.vx *= 0.8;
        if (Math.abs(c.vy) < 1.2) c.vy = 0;
      }
      const resting = c.y >= FLOOR_Y - 1e-6 && Math.abs(c.vy) < 0.01 && Math.abs(c.vx) < 0.6;
      if (resting || this.time > this.flight.until) this.flight = null;
    } else {
      const tr = this.travel;
      // Held: follows the hand closely (dangling lag); running: a quicker version of the usual spring.
      const wt = tr ? (tr.mode === 'held' ? 16 : Math.max(wc, 6.5)) : wc;
      const zt = tr ? (tr.mode === 'held' ? 0.55 : Math.max(zc, 0.7)) : zc;
      const gx = tr ? tr.x + tx * 0.3 : this.rest.x + tx;
      const gy = tr ? tr.y + ty * 0.3 : this.rest.y + ty;
      c.vx += (wt * wt * (gx - c.x) - 2 * zt * wt * c.vx) * dt;
      c.vy += (wt * wt * (gy - c.y) - 2 * zt * wt * c.vy) * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
    }
    this.updateStrokes(dt, reduced);
    const travel = this.updateChase(dt, reduced);
    this.updateAmbientStrays(dt, pose, reduced);
    this.spinAngle += tune.spin * 0.9 * (reduced ? 0.25 : 1) * dt;
    const spinCos = Math.cos(this.spinAngle);
    const spinSin = Math.sin(this.spinAngle);
    const trail = tune.trail * (reduced ? 0.3 : 1);

    const wt = 7;
    const zt = reduced ? 1 : 0.55;
    const targetTilt = pose.tilt * (reduced ? 0.4 : 1);
    // Spins and flips end a full turn away; unwrap so the body never spins back.
    while (this.tilt - targetTilt > Math.PI) this.tilt -= TAU;
    while (this.tilt - targetTilt < -Math.PI) this.tilt += TAU;
    this.tiltV += (wt * wt * (targetTilt - this.tilt) - 2 * zt * wt * this.tiltV) * dt;
    this.tilt += this.tiltV * dt;
    this.ringPhase += pose.ringSpin * (reduced ? 0.15 : 1) * dt;
    // Keep the result dot (and the camera's focus) while it fades out, so the zoom-out is smooth.
    if (this.perf.highlightId >= 0) {
      this.highlightId = this.perf.highlightId;
      this.alternateIds = this.perf.alternateIds;
    } else if (this.highlightAmount < 0.02 && this.camera.zoom < 1.01) {
      this.highlightId = -1;
      this.alternateIds = [];
    }
    this.highlightAmount += (pose.highlight - this.highlightAmount) * Math.min(1, dt * 6);
    this.brightness += (pose.brightness - this.brightness) * Math.min(1, dt * 4);
    // Tint: in over ~0.8 s (dots catching the idea), back out over ~1.5 s.
    this.tintAmt += (this.tintWant - this.tintAmt) * Math.min(1, dt * (this.tintWant > this.tintAmt ? 3.5 : 2));
    if (this.tintWant === 0 && this.tintAmt < 0.002) {
      this.tintAmt = 0;
      this.tintColors = [];
    }

    const cos = Math.cos(this.tilt);
    const sin = Math.sin(this.tilt);
    const energy = tune.energy * pose.liveliness * (reduced ? 0.15 : 1);
    const breathAmp = 0.045 * pose.breathe * (0.4 + tune.energy) * (reduced ? 0.35 : 1);
    const breath = 1 + breathAmp * Math.sin((2 * Math.PI * this.time) / pose.breathPeriod);
    const w0 = lerp(5, 15, tune.cohesion) * (reduced ? 0.8 : 1);
    const z0 = reduced ? 1.05 : lerp(0.95, 0.32, tune.elasticity);
    const jitter = reduced ? 0 : pose.jitter * (0.5 + tune.energy);
    const swirl = pose.swirl * (reduced ? 0.2 : 1);
    const sign = pose.sign > 0 ? this.signAssignment(pose.signText) : null;
    const signAt = sign ? this.signOrigin(sign) : { x: 0, y: 0 };
    const glassAmt = pose.hourglass > 0 ? smooth(pose.hourglass) : 0;
    this.formationAmt = this.formation ? smooth(pose.guest) : 0;
    const roles = this.formationAmt > 0 ? this.formationSlots() : null;
    // Follow the voice like a level meter: quick to rise, a little slower to fall.
    this.formationKick *= Math.exp(-dt * 5);
    const want = Math.max(this.formationTarget, this.formationKick);
    this.formationLevel += (want - this.formationLevel) * Math.min(1, dt * (want > this.formationLevel ? 32 : 14));
    const voice = this.formationLevel;
    if (roles) this.figureAmount = Math.max(this.figureAmount, this.formationAmt);
    const glass = glassAmt > 0 ? this.hourglassRoles() : null;
    const above = glass ? sandAbove(glass.layout.sand, this.timerProgress) : 0;
    if (glass) this.figureAmount = Math.max(this.figureAmount, glassAmt);
    this.figureAmount += ((sign ? pose.sign : 0) - this.figureAmount) * Math.min(1, dt * 8);
    const nest = this.nestRoles;
    const smileAmt = pose.smile * (reduced ? 0.6 : 1);
    const face = smileAmt > 0 ? this.faceSpots(pose.face) : null;
    const scouts = this.perf.scouts;
    // Pointing: eases out and back; never while it is asked to be a 3D object (a prop, a preview) or a
    // guest's figure. The search brain fading out after a found note doesn't stop it.
    const pointWant = this.pointWorld && this.obj3dWant === 0 && this.formationAmt < 0.01 && !glass ? 1 : 0;
    this.pointAmt += (pointWant - this.pointAmt) * Math.min(1, dt * (pointWant ? 3 : 5));
    const pointer = this.pointAmt > 0.002 ? this.pointerIds(c, sign) : null;
    const pointS = smooth(this.pointAmt);
    const n = this.particles.length;
    const markAmt = smooth(this.markAmt);
    const marks = markAmt > 0.001 ? this.markSlots() : null;
    if (marks) this.figureAmount = Math.max(this.figureAmount, markAmt);
    const objAmt = smooth(this.obj3dAmt);
    const obj = objAmt > 0.001 ? this.obj3dSlots() : null;
    let objCos = 1;
    let objSin = 0;
    if (obj) {
      this.figureAmount = Math.max(this.figureAmount, objAmt);
      this.obj3dTurn += OBJ3D_TURN * (reduced ? 0.25 : 1) * dt;
      objCos = Math.cos(this.obj3dTurn);
      objSin = Math.sin(this.obj3dTurn);
      this.objRot = { cos: objCos, sin: objSin };
    } else if (this.objPlace.size) this.objPlace.clear();
    // Heavy music: a ragged star whose spikes re-form (new angle, new lengths) on every beat.
    const spikes = clamp01(pose.spikes) * (reduced ? 0.3 : 1);
    const spikeSeed = reduced ? this.seed : (this.seed ^ Math.imul(this.beats + 1, 0x9e3779b1)) >>> 0;
    const spikePhase = hash01(spikeSeed, 3) * TAU;
    // Chill music: the outer dots drift out into a slow, tilted ring.
    const orbitAmt = smooth(clamp01(pose.orbit));
    const orbiters = orbitAmt > 0.001 ? this.orbiters() : null;
    const orbitCos = Math.cos(ORBIT_TILT);
    const orbitSin = Math.sin(ORBIT_TILT);
    // Tuner: a tick scale along the needle's path, built from dots the note doesn't need.
    const ticks = this.tuner && this.perf.intent.kind === 'tune' && sign ? this.tunerTicks(sign) : null;
    if (!ticks) this.tickRoles = null;
    // In a hand: pack in and go dark (quick to burst out, a little slower to close).
    const encWant = pose.enclosed;
    const wasEnc = this.enclosedAmt;
    // Swirls in over ~0.6 s; bursts out in ~60 ms.
    this.enclosedAmt += (encWant - this.enclosedAmt) * Math.min(1, dt * (encWant > this.enclosedAmt ? 3.6 : 16));
    // The hand model speaks ~10×/s and jitters: follow it smoothly, let go a little slower.
    const cupWas = this.cupAmt;
    this.cupAmt += (this.cupWant - this.cupAmt) * Math.min(1, dt * (this.cupWant > this.cupAmt ? 6 : 3));
    if (cupWas < 0.01 && wasEnc < 0.01 && (this.cupAmt >= 0.01 || this.enclosedAmt >= 0.01)) {
      this.swirlDir = hash01(Math.round(this.time * 10), this.seed) < 0.5 ? 1 : -1; // not always the same way
    }
    if (encWant > 0.5 && !this.enclosure) {
      this.enclosure = { start: this.time, pool: this.enclosureStrays(), seed: (hash(this.perf.intent.requestId) ^ this.seed) >>> 0, burst: false };
    }
    // Let go: the moment a packed-in body opens, every dot gets one outward kick (once).
    const burst = encWant < 0.5 && wasEnc > 0.6 && this.enclosure !== null && !this.enclosure.burst;
    if (burst) this.enclosure!.burst = true;
    const burstSeed = burst ? this.enclosure!.seed : 0;
    if (encWant < 0.5 && this.enclosedAmt < 0.02) this.enclosure = null;
    const enc = this.enclosedAmt;
    const cup = this.cupAmt * (1 - enc);
    // The swirl follows the grasp in; on the way out it unwinds slowly, so the burst stays
    // straight out and it unspools while it regroups.
    this.swirlAmt = enc >= this.swirlAmt ? enc : this.swirlAmt + (enc - this.swirlAmt) * Math.min(1, dt * 2.5);
    const swirlIn = this.swirlAmt;
    const swirlScale = reduced ? 0.3 : 1;
    const leaking = enc > 0.001 && this.enclosure ? this.leakingStrays(reduced) : null;
    // Camera: zoom toward the highlighted result dot (much gentler with reduced motion).
    const zoomTarget = reduced ? 1 + (pose.zoom - 1) * 0.06 : pose.zoom;
    this.camera.zoom += (zoomTarget - this.camera.zoom) * Math.min(1, dt * 5);
    const hp = this.particles[this.highlightId];
    if (hp) this.focus = { x: hp.x, y: hp.y };
    const w = this.camera.zoom > 1.001 ? Math.min(1, (this.camera.zoom - 1) / 1.5) : 0;
    this.camera.x = this.focus.x * w;
    this.camera.y = this.focus.y * w;
    // Finders: where each one is now (from the centre), and the spots lit as they check them.
    const finderAt = pose.finders > 0.001 ? this.stepFinders(reduced) : null;
    const checked = finderAt ? this.finderSparks() : null;
    // The dot that found it holds still; the other seekers circle it (the discovery dance).
    const seekers = this.perf.intent.referenceId?.startsWith('src-') ? this.reachIds : this.finderIds;
    const found = pose.gather > 0.001 ? this.particles[this.perf.highlightId] : undefined;

    const toyOut = this.toyWant && !this.ball && !sign && !face && !glass && !roles && !marks && !obj && !this.tuner && pose.ring < 0.01 && enc < 0.01;
    this.toyAmt += ((toyOut ? 1 : 0) - this.toyAmt) * Math.min(1, dt * 6);
    if (!toyOut && this.toyAmt < 0.005) this.toyAmt = 0;
    const toy = smooth(this.toyAmt);
    const transit = this.transit;
    if (transit) {
      const t = this.time - transit.start;
      if (transit.mode === 'out' && t >= LEAVE_S) transit.mode = 'gone';
      if (transit.mode === 'in' && t >= ARRIVE_S && (!transit.note || noteHeld(t) === 0)) this.transit = null;
    }

    for (const p of this.particles) {
      // Resting silhouette, breathing and internal drift.
      const wob = 0.09 * energy;
      const k = this.spreadFactor[p.id] ?? 1;
      // Turn the ball: rotate the home point about the vertical axis, keep its depth for rendering.
      const rx = p.hx * spinCos + p.hz * spinSin;
      p.depth = -p.hx * spinSin + p.hz * spinCos;
      let lx = rx * k * pose.sx * breath + wob * Math.sin(this.time * p.freq + p.phase);
      let ly = p.hy * k * pose.sy * breath + wob * Math.cos(this.time * p.freq * 0.8 + p.phase * 1.3);
      if (vf.level > 0) {
        lx *= vScale * vSx;
        ly *= vScale * vSy;
      }
      if (spikes > 0.001) {
        const r = Math.hypot(lx, ly);
        if (r > 1e-6) {
          const u = ((Math.atan2(ly, lx) - spikePhase) / TAU) * SPIKE_COUNT;
          const nearest = Math.round(u);
          const prof = Math.max(0, Math.cos((u - nearest) * TAU)) ** 4;
          const len = 0.5 + 0.5 * hash01(((nearest % SPIKE_COUNT) + SPIKE_COUNT) % SPIKE_COUNT, spikeSeed);
          const outer = clamp01(r / 0.9) ** 1.5;
          const k2 = 1 + spikes * 1.6 * prof * len * outer;
          lx *= k2;
          ly *= k2;
        }
      }

      // Swimming: the swarm sways and eddies churn through it, so the body never sets stiff
      // around its limbs (limb dots leave this to their limb).
      if (this.walkAmt > 0.001 && !this.limbDots.has(p.id)) {
        const k = this.walkAmt;
        const t = this.time;
        const a = k * STROKE.sway * Math.sin(t * 1.7 + p.hy * 1.3) * (0.4 + 0.6 * Math.hypot(lx, ly));
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const rx2 = lx * ca - ly * sa;
        const ry2 = lx * sa + ly * ca;
        lx = rx2 + k * STROKE.eddy * Math.sin(ry2 * 2.3 + t * 2.9 + p.phase * 0.5);
        ly = ry2 + k * STROKE.eddy * Math.cos(rx2 * 2.1 - t * 2.3 + p.phase * 0.5);
      }

      // Travelling styles besides crawling (after the churn, so the sway doesn't tip their shapes): the whole swarm rolls, hops, ribbons or inches along.
      if (this.walkAmt > 0.001 && !this.limbDots.has(p.id)) {
        const styled = this.styleShape(lx, ly);
        lx = styled.x;
        ly = styled.y;
      }

      // A face: its feature dots gather and brighten; the other dots clear out of the face
      // towards a soft rim (a round head) and dim a little, so the features read against open space.
      let faceRole = 0;
      if (face) {
        const spot = face.get(p.id);
        if (spot) {
          lx = lerp(lx, spot.x, smileAmt);
          ly = lerp(ly, spot.y, smileAmt);
          faceRole = 1;
        } else {
          faceRole = -1;
          const r = Math.hypot(lx, ly);
          if (r < FACE_CLEAR && r > 1e-6) {
            const to = FACE_CLEAR + (FACE_RIM - FACE_CLEAR) * (r / FACE_CLEAR);
            const k2 = lerp(1, to / r, smileAmt);
            lx *= k2;
            ly *= k2;
          }
        }
      }

      // Chase: dots at the back of the movement follow the body's path a little
      // later (a tail/cape); one or two leaders run slightly ahead.
      let lagTarget = 0;
      const chasing = trail > 0 && travel > 0.01;
      const leader = chasing ? this.leaders.indexOf(p.id) : -1;
      if (chasing) {
        if (leader >= 0) lagTarget = -LEAD_S * trail * (leader === 0 ? 1 : 0.6);
        else {
          const r = Math.hypot(p.hx, p.hy) || 1;
          const front = (p.hx * this.moveDir.x + p.hy * this.moveDir.y) / Math.max(r, 0.6);
          const back = Math.min(1, Math.max(0, (1 - front) / 2));
          lagTarget = MAX_LAG_S * trail * (0.12 + 0.88 * back ** 1.3) * (0.85 + 0.3 * (p.phase / TAU)) * travel * (1 - 0.3 * this.walkAmt);
        }
      }
      // A straggler hangs back on the body's path; let go, it hurries to catch up.
      const straggler = this.walkAmt > 0.001 ? this.stragglers.get(p.id) : undefined;
      if (straggler) lagTarget = Math.max(lagTarget, straggler.lag * this.walkAmt);
      const anchor = this.anchor;
      if (lagTarget === 0 && Math.abs(p.lag) < 1e-4) {
        p.lag = 0;
        anchor.x = c.x;
        anchor.y = c.y;
      } else {
        p.lag += (lagTarget - p.lag) * Math.min(1, dt * (lagTarget > p.lag ? 6 : 2.5));
        if (p.lag >= 0) this.trailAt(p.lag);
        else {
          anchor.x = c.x - c.vx * p.lag;
          anchor.y = c.y - c.vy * p.lag;
        }
      }

      // Rotate into the lean, then place on the (possibly delayed) center of mass.
      let tx2 = anchor.x + lx * cos - ly * sin;
      let ty2 = anchor.y + lx * sin + ly * cos;
      // Leaders steer to the current front edge of the movement, whichever way it turns.
      if (leader >= 0) {
        const k = leader === 0 ? 1.0 : 0.85;
        const side = leader === 0 ? 0.08 : -0.12;
        const fx = anchor.x + this.moveDir.x * k - this.moveDir.y * side;
        const fy = anchor.y + this.moveDir.y * k + this.moveDir.x * side;
        const amt = Math.min(1, travel * 1.4) * Math.min(1, trail * 1.5);
        tx2 = lerp(tx2, fx, amt);
        ty2 = lerp(ty2, fy, amt);
      }
      // A limb dot: the leader goes where the stroke sends it; the school fills a tapering,
      // curling, undulating tentacle behind it, swimming the leader's path like a school of fish.
      const limbDot = this.walkAmt > 0.001 ? this.limbDots.get(p.id) : undefined;
      let limbK = 0;
      if (limbDot) {
        const limb = this.limbs.get(limbDot[0]);
        if (limb) {
          limbK = limb.env * this.walkAmt;
          let gx = limb.target.x;
          let gy = limb.target.y;
          if (limbDot[1] > 0) {
            const slot = limb.slots[limbDot[1] - 1]!;
            const f = slot.f;
            // Along the line from the tip back to the body…
            const ax = limb.target.x;
            const ay = limb.target.y;
            const dx = limb.edge.x - ax;
            const dy = limb.edge.y - ay;
            const len = Math.hypot(dx, dy) || 1e-6;
            const nx = -dy / len;
            const ny = dx / len;
            // …turned so "up" is the limb's own side, then curled and waved across it…
            const sgn = ny * limb.side >= 0 ? 1 : -1;
            const across =
              sgn * (STROKE.curl * Math.sin(Math.PI * f) * Math.min(1, len / 1.5) +
                STROKE.wave * Math.sin((f / STROKE.waveLength) * TAU - this.time * STROKE.waveSpeed + limb.phase) * f * (1 - f) * 4) +
              slot.o * lerp(STROKE.girthTip, STROKE.girthBase, f);
            const lx = ax + dx * f + nx * across;
            const ly = ay + dy * f + ny * across;
            // …and where the leader was a moment ago (the school swims its path), more while it reaches.
            const back = Math.round((f * STROKE.followLag) / FIXED_DT);
            const q = limb.path[Math.max(0, limb.path.length - 1 - back)]!;
            const wPath = (limb.u < STROKE.reachFrac ? 0.5 : 0.15) * (1 - f);
            gx = lerp(lx, q.x + nx * slot.o * lerp(STROKE.girthTip, STROKE.girthBase, f), wPath);
            gy = lerp(ly, q.y + ny * slot.o * lerp(STROKE.girthTip, STROKE.girthBase, f), wPath);
          }
          tx2 = lerp(tx2, gx, limbK);
          ty2 = lerp(ty2, gy, limbK);
        }
      }

      let visTarget = 1;
      if (sign) {
        const dot = sign.assign.get(p.id);
        // The tuner's needle and tick dots come from the tucked-away ones; they stay visible.
        const keep = this.tuner && this.perf.intent.kind === 'tune' && (p.id === this.ballId || ticks?.has(p.id));
        const tuck = dot || keep ? undefined : sign.hidden.get(p.id);
        const target = dot ?? tuck;
        if (target) {
          // Staggered cascade so the figure forms from left to right, not all at once.
          const stagger = clamp01((pose.sign - ((target.x * sign.pitch) / 6 + 0.5) * 0.25) / 0.75);
          const amount = smooth(stagger);
          tx2 = lerp(tx2, signAt.x + target.x * sign.pitch, amount);
          ty2 = lerp(ty2, signAt.y + SIGN_Y + target.y * sign.pitch, amount);
          // Dots the figure doesn't need tuck in behind a figure dot and fade out.
          if (tuck) visTarget = 1 - amount;
        }
      }
      if (marks) {
        // The mark: assigned dots go to their spot (breathing very slightly, upright); the rest
        // step in behind it and fade.
        const spot = marks.get(p.id);
        const k = 1 + 0.015 * Math.sin(this.time * 1.6);
        if (spot) {
          tx2 = lerp(tx2, c.x + spot.x * k, markAmt);
          ty2 = lerp(ty2, c.y + spot.y * k, markAmt);
          visTarget = lerp(visTarget, 1, markAmt);
        } else {
          tx2 = lerp(tx2, c.x + (tx2 - c.x) * 0.4, markAmt);
          ty2 = lerp(ty2, c.y + (ty2 - c.y) * 0.4, markAmt);
          visTarget = Math.min(visTarget, 1 - markAmt);
        }
      }
      if (obj) {
        // A turning 3D object: rotate about the vertical axis, tip it a little toward the viewer
        // so the top shows, then project with a touch of perspective. Depth sizes and brightens.
        const q = obj.get(p.id);
        if (q) {
          const x1 = q.x * objCos + q.z * objSin;
          const z1 = -q.x * objSin + q.z * objCos;
          const y2 = q.y * OBJ3D_TIP_COS - z1 * OBJ3D_TIP_SIN;
          const z2 = q.y * OBJ3D_TIP_SIN + z1 * OBJ3D_TIP_COS;
          const persp = 1 / (1 - 0.18 * z2);
          this.objPlace.set(p.id, { x: x1 * OBJ3D_SCALE * persp, y: -y2 * OBJ3D_SCALE * persp });
          tx2 = lerp(tx2, c.x + x1 * OBJ3D_SCALE * persp, objAmt);
          ty2 = lerp(ty2, c.y - y2 * OBJ3D_SCALE * persp, objAmt);
          p.depth = lerp(p.depth, Math.max(-1, Math.min(1, z2)), objAmt);
          visTarget = lerp(visTarget, 1, objAmt);
        } else if (!(pose.finders > 0.001 && (this.finderIds.includes(p.id) || p.id === this.perf.highlightId)) && p.id !== this.filing?.id) {
          // Spare dots tuck in and fade; finders and the answer's dot stay out and visible.
          tx2 = lerp(tx2, c.x + (tx2 - c.x) * 0.3, objAmt);
          ty2 = lerp(ty2, c.y + (ty2 - c.y) * 0.3, objAmt);
          visTarget = Math.min(visTarget, 1 - objAmt);
        }
      }
      if (glass) {
        // Hourglass: frame, sand (draining with the timer) and a trickle; spare dots tuck into the base.
        const f = glass.frame.get(p.id);
        const si = glass.sand.get(p.id) ?? -1;
        const st = glass.stream.get(p.id) ?? -1;
        let pt: { x: number; y: number };
        if (f !== undefined) pt = glass.layout.frame[f]!;
        else if (si >= 0) pt = sandSlot(glass.layout, si, above);
        else if (st >= 0) pt = above > 0 ? streamPoint(glass.layout, st, this.time, above) : glass.layout.bottom[0]!;
        else {
          pt = glass.layout.frame[p.id % glass.layout.frame.length]!;
          visTarget = 1 - glassAmt;
        }
        tx2 = lerp(tx2, c.x + pt.x, glassAmt);
        ty2 = lerp(ty2, c.y + pt.y, glassAmt);
        if (st >= 0 && above === 0) visTarget = 1 - glassAmt;
      }
      const nestSlot = nest?.get(p.id);
      let nestAmt = 0;
      if (nestSlot) {
        const at = { x: this.rest.x + nestSlot.x, y: this.rest.y + nestSlot.y };
        if (reduced) {
          // No travelling: the dot fades out where it was and in where it belongs.
          const k = Math.min(this.nestClock / 1.6, this.nestHold);
          nestAmt = k > 0.4 ? 1 : 0;
          visTarget = k > 0 && k < 0.75 ? 0 : visTarget;
        } else nestAmt = laid(nestSlot, this.nestClock) * smooth(this.nestHold);
        tx2 = lerp(tx2, at.x, nestAmt);
        ty2 = lerp(ty2, at.y, nestAmt);
        p.depth = lerp(p.depth, nestSlot.depth * 0.8, nestAmt);
      }
      // In a hand: packed into a small ball and hidden; a stray that slips out between the
      // fingers shows as it pokes out, wriggles, and is pulled back in.
      const leak = leaking?.get(p.id);
      if (enc > 0.001 || cup > 0.001 || swirlIn > 0.001) {
        if (leak && enc > 0.001) {
          const r = 0.34 + 0.75 * leak.out;
          const wig = 0.07 * leak.wiggle * leak.out;
          tx2 = lerp(tx2, c.x + leak.dx * r - leak.dy * wig, enc);
          ty2 = lerp(ty2, c.y + leak.dy * r + leak.dx * wig, enc);
          visTarget = Math.min(visTarget, 1 - enc * (1 - smooth(clamp01(leak.out * 3))));
        } else {
          // Swirl in like water down a drain (inner dots turn further), shrinking as it goes;
          // a hand only closing around it gives a huddle and a first quarter-turn. Dots fade
          // only near the end, as they reach the middle of the fist.
          const dx = tx2 - c.x;
          const dy = ty2 - c.y;
          const rn = clamp01(Math.hypot(dx, dy) / 1.1);
          const ang = this.swirlDir * swirlScale * (swirlIn * (1.4 + 1.6 * (1 - rn)) + cup * (0.25 + 0.35 * (1 - rn)));
          const s = lerp(lerp(1, 0.6, cup), 0.28, enc);
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          tx2 = c.x + (dx * ca - dy * sa) * s;
          ty2 = c.y + (dx * sa + dy * ca) * s;
          visTarget = Math.min(visTarget, 1 - smooth(clamp01((enc - 0.4) / 0.55)));
        }
      }
      const pk = pointer ? pointer.ids.get(p.id) : undefined;
      if (pointer && pk !== undefined) {
        // A dotted line from the edge of the body toward the spot, most of the way there.
        const reach = Math.min(pointer.dist * 0.6, 2) * (reduced ? 0.6 : 1);
        const u = (pk + 1) / POINT_DOTS;
        tx2 = lerp(tx2, c.x + pointer.dir.x * (0.9 + reach * u), pointS);
        ty2 = lerp(ty2, c.y + pointer.dir.y * (0.9 + reach * u), pointS);
        visTarget = lerp(visTarget, 1, pointS);
      }
      p.vis += (visTarget - p.vis) * Math.min(1, dt * 10);

      let lumTarget = 1;
      if (pose.ring > 0) {
        // Loading ring: ordered by home angle so dots don't cross; a brighter comet head runs ahead.
        const rank = this.ringRank[p.id] ?? 0;
        const a = (rank / n) * Math.PI * 2 + this.ringPhase;
        const r = 0.85 + 0.07 * Math.sin(p.id * 7.3);
        const amt = smooth(pose.ring);
        tx2 = lerp(tx2, c.x + Math.cos(a) * r, amt);
        ty2 = lerp(ty2, c.y + Math.sin(a) * r, amt);
        const rel = (((rank / n) * Math.PI * 2 - this.ringPhase * 0.6) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2);
        lumTarget = lerp(1, 0.3 + 0.9 * (1 - rel) ** 2, amt);
      }
      if (orbiters?.has(p.id)) {
        // Orbit: each dot keeps its place around the ring (its home angle) and the ring turns slowly.
        // The near half (lower) is brighter and larger, the far half dimmer: a little planet's ring.
        const a = Math.atan2(p.hy, p.hx) + this.time * ORBIT_SPEED * (reduced ? 0.2 : 1);
        const R = ORBIT_R * (0.9 + 0.2 * hash01(p.id, 11));
        const ex = Math.cos(a) * R;
        const ey = Math.sin(a) * R * ORBIT_SQUASH;
        tx2 = lerp(tx2, c.x + ex * orbitCos - ey * orbitSin, orbitAmt);
        ty2 = lerp(ty2, c.y + ex * orbitSin + ey * orbitCos, orbitAmt);
        const front = Math.sin(a);
        p.depth = lerp(p.depth, front, orbitAmt);
        lumTarget = lerp(lumTarget, 0.75 + 0.4 * front, orbitAmt);
      }
      // The far side of a 3D object is dimmer, so the shape reads as solid while it turns.
      if (obj?.has(p.id)) lumTarget = lerp(lumTarget, 0.85 + 0.3 * Math.max(-1, Math.min(1, p.depth)), objAmt);
      // Searching itself: a wavefront runs out from the centre; each dot glows as it passes.
      let spark = 0;
      if (pose.wave > 0.001) {
        const R = (((this.time - this.waveStart) % WAVE_PERIOD) / WAVE_PERIOD) * WAVE_REACH;
        const r = Math.hypot(p.x - c.x, p.y - c.y);
        spark = pose.wave * Math.exp(-(((r - R) / WAVE_WIDTH) ** 2));
      }
      for (const rp of this.ripples) {
        const o = this.particles[rp.id]!;
        const age = this.time - rp.start;
        const d = Math.hypot(p.x - o.x, p.y - o.y);
        spark = Math.max(spark, (1 - age / RIPPLE_LIFE) * Math.exp(-(((d - age * RIPPLE_SPEED) / WAVE_WIDTH) ** 2)));
      }
      const lit = checked?.get(p.id) ?? 0;
      if (lit > spark) spark = lit;
      p.spark = spark;
      if (spark > 0) lumTarget *= 1 + 1.9 * spark;
      // Reaching outward: edge dots stretch out of the body and sweep around, feeling for something.
      if (pose.reach > 0.001) {
        const k = this.reachIds.indexOf(p.id);
        if (k >= 0) {
          const r0 = Math.hypot(p.hx, p.hy) || 1;
          const m = reduced ? 0.25 : 1;
          const wob = 0.08 * m * Math.sin(this.time * 2.3 + k * 1.7);
          const sweep = 0.5 * m * Math.sin(this.time * 0.9 + k * 1.9);
          const out = r0 + REACH_OUT * pose.reach * (0.95 + 0.2 * Math.sin(this.time * 1.4 + k * 2.6)) + wob;
          const a = Math.atan2(p.hy, p.hx) + sweep * pose.reach;
          tx2 = lerp(tx2, c.x + Math.cos(a) * out, pose.reach);
          ty2 = lerp(ty2, c.y + Math.sin(a) * out, pose.reach);
          lumTarget *= 1 + 0.6 * pose.reach;
        }
      }
      // Filing a saved note: its dot comes in at the front, glowing, arcs to its place on a fold
      // and settles there (a ripple and signals run out from it).
      if (this.filing && p.id === this.filing.id && obj) {
        const t = this.time - this.filing.start;
        const dest = this.objPlace.get(p.id) ?? this.objPlace.get(this.fileHome(p.id)) ?? { x: 0, y: 0 };
        const front = { x: 0, y: -0.15 };
        const travel = smooth(clamp01((t - FILE_ARRIVE) / (FILE_SETTLE - 0.15 - FILE_ARRIVE)));
        const lift = 0.35 * Math.sin(Math.PI * travel); // a little arc over the folds
        const x = lerp(front.x, dest.x, travel);
        const y = lerp(front.y, dest.y, travel) - lift;
        const k = smooth(clamp01(t / FILE_ARRIVE)) * (1 - smooth(clamp01((t - FILE_SETTLE) / 0.3)));
        tx2 = lerp(tx2, c.x + x, k);
        ty2 = lerp(ty2, c.y + y, k);
        p.depth = lerp(p.depth, 1, k * (1 - travel)); // in front while it travels
        visTarget = 1;
      }
      // Finders hop from spot to spot through the body; the one that found it stops where it was.
      const fk = finderAt ? this.finderIds.indexOf(p.id) : -1;
      if (fk >= 0) {
        const at = p.id === this.perf.highlightId && this.foundAt ? this.foundAt : finderAt![fk]!;
        tx2 = lerp(tx2, c.x + at.x, pose.finders);
        ty2 = lerp(ty2, c.y + at.y, pose.finders);
        lumTarget *= 1 + 0.9 * pose.finders;
      }
      // Gather: the other seekers rush to the dot that found it and circle it.
      let gathered = 0;
      if (found && p.id !== found.id) {
        const k = seekers.indexOf(p.id);
        if (k >= 0) {
          const a = (k / seekers.length) * TAU + this.time * (reduced ? 0.6 : 2.2);
          const r = 0.16 + 0.03 * Math.sin(this.time * 3 + k);
          gathered = pose.gather;
          tx2 = lerp(tx2, found.x + Math.cos(a) * r, gathered);
          ty2 = lerp(ty2, found.y + Math.sin(a) * r * 0.8, gathered);
        }
      }
      if (p.id === this.perf.highlightId && (pose.highlight > 0 || pose.highlightPull > 0)) {
        tx2 = lerp(tx2, c.x, pose.highlightPull);
        ty2 = lerp(ty2, c.y - 0.1, pose.highlightPull);
        lumTarget = 1 + 1.5 * pose.highlight;
      } else if (pose.highlight > 0 && this.perf.alternateIds.includes(p.id)) {
        lumTarget = 1 + 0.4 * pose.highlight;
      } else if (pose.dim > 0) {
        lumTarget *= 1 - 0.65 * pose.dim;
      }
      if (gathered > 0) lumTarget = Math.max(lumTarget, 1 + 0.7 * gathered);
      // Finders stay bright while the rest of the body dims around them.
      if (fk >= 0) lumTarget = Math.max(lumTarget, 1 + 1.4 * pose.finders);
      const filed = this.filing?.id === p.id ? this.filingDot : null;
      if (filed) lumTarget = Math.max(lumTarget, 1 + 1.6 * filed.amount);
      if (vf.level > 0) lumTarget *= 1 + 0.35 * vf.level;
      if (leak) lumTarget *= 1 + 0.5 * enc;
      // Rolling: two opposite bands of dots shine as they ride round the ball, so the turn shows.
      const rollW = this.walkAmt > 0.001 ? this.styleAmt.roll * this.walkAmt : 0;
      if (rollW > 0.001 && !limbDot) {
        const mark = clamp01((Math.cos(2 * Math.atan2(p.hy, p.hx)) - 0.55) / 0.45);
        lumTarget *= 1 + (STYLE.rollMark * mark - 0.3 * (1 - mark)) * rollW;
      }
      // Swimming: the limb leaders shine, their schools a little less towards the back.
      if (limbDot && limbK > 0) {
        const f = limbDot[1] === 0 ? 0 : (this.limbs.get(limbDot[0])?.slots[limbDot[1] - 1]?.f ?? 1);
        lumTarget *= 1 + (limbDot[1] === 0 ? 1.6 : 0.8 * (1 - f)) * limbK;
      }
      if (faceRole === 1) lumTarget *= 1 + 0.8 * smileAmt;
      else if (faceRole === -1) lumTarget *= 1 - 0.4 * smileAmt;
      if (roles) {
        const slot = roles.get(p.id);
        const fa = this.formationAmt;
        if (slot) {
          // The guest says where its figure is and how bright (its own living motion; much smaller
          // with reduced motion). The body only steers its dots there.
          const at = this.formation!.animate?.(slot, { t: this.time, voice, motion: reduced ? 0.2 : 1, id: p.id }) ?? { x: slot.x, y: slot.y, lum: slot.lum * (1 + 1.8 * voice * slot.pulse + 0.3 * voice) };
          tx2 = lerp(tx2, c.x + at.x, fa);
          ty2 = lerp(ty2, c.y + at.y, fa);
          lumTarget = lerp(lumTarget, at.lum, fa);
        } else {
          visTarget = 1 - fa;
          p.vis += (visTarget - p.vis) * Math.min(1, dt * 10);
        }
      }
      if (pk !== undefined) {
        // A pulse runs out along the line, again and again ("over there"); steady with reduced motion.
        const ph = (((this.time * 0.9 - (pk + 1) / POINT_DOTS) % 1) + 1) % 1;
        const pulse = reduced ? 0.4 : Math.max(0, 1 - ph * 4);
        lumTarget = lerp(lumTarget, 1.5 + 1.5 * pulse, pointS);
      }
      // The nest stays readable around a dim sleeper, and quieter than a body that is awake.
      if (nestAmt > 0) lumTarget *= lerp(1, lerp(1.35, 0.85, this.nestSit), nestAmt);
      p.lum += (lumTarget - p.lum) * Math.min(1, dt * 8);

      if (pose.puff > 0) {
        const k = this.puffIds.indexOf(p.id);
        if (k >= 0) {
          // Snore bubbles: rise, drift, pop back into the body.
          const cyc = (this.time / 3.2 + k / PUFF_COUNT) % 1;
          const rise = pose.puff * (reduced ? 0.4 : 1) * cyc;
          ty2 -= rise * 1.4;
          tx2 += rise * (0.25 + 0.15 * Math.sin(this.time * 2 + k * 2));
        }
      }

      let juggled = false;
      if (pose.juggle > 0) {
        const k = this.puffIds.indexOf(p.id);
        if (k >= 0) {
          // Three-ball cascade above the body: alternate high and low arcs, crossing in the middle.
          const phase = (this.time / 1.1 + k / 3) % 1;
          const leftToRight = phase < 0.5;
          const s = (phase * 2) % 1;
          const x = leftToRight ? -0.38 + 0.76 * s : 0.38 - 0.76 * s;
          const y = c.y - 1.1 - (leftToRight ? 1.15 : 0.75) * 4 * s * (1 - s);
          const amt = smooth(pose.juggle) * (reduced ? 0.5 : 1);
          tx2 = lerp(tx2, c.x + x, amt);
          ty2 = lerp(ty2, y, amt);
          juggled = amt > 0.05;
        }
      }

      if (pose.split > 0.001) {
        // Shadow boxing: odd dots form the right half, even dots the left, each a smaller copy of
        // the body; the half named by `jab` lunges at the other, which rocks back.
        const side = p.id & 1 ? 1 : -1;
        const s = smooth(pose.split);
        const k = lerp(1, 0.55, s);
        const lunge = Math.max(0, side * pose.jab) * (reduced ? 0.4 : 1);
        const recoil = Math.max(0, -side * pose.jab) * (reduced ? 0.4 : 1);
        tx2 = c.x + (tx2 - c.x) * k + side * s * (1.05 - 0.4 * lunge + 0.12 * recoil);
        ty2 = c.y + (ty2 - c.y) * k;
      }

      if (pose.scout > 0 && this.focusWorld && scouts.includes(p.id)) {
        const fx = this.focusWorld.x - tx2;
        const fy = this.focusWorld.y - ty2;
        const d = Math.hypot(fx, fy) || 1;
        const reach = Math.min(d * 0.4, 1.3) * pose.scout * (reduced ? 0.4 : 1);
        tx2 += (fx / d) * reach;
        ty2 += (fy / d) * reach;
      }

      if (pose.stray > 0 && p.id === this.perf.strayId) {
        const d = this.perf.strayDir;
        const wander = 1.9 * pose.stray * (reduced ? 0.5 : 1);
        const curl = 0.35 * Math.sin(this.time * 1.7) * pose.stray;
        tx2 += d.x * wander - d.y * curl;
        ty2 += d.y * wander + d.x * curl;
      }

      // Idle strays: out, hover with a lazy curl, come home.
      // (An escaping dot is the point of the joke, so it stays visible.)
      let wandering = pose.stray > 0 && p.id === this.perf.strayId && this.perf.intent.variant !== 'escape';
      if (this.ambientGate > 0.01) {
        for (const a of this.ambient) {
          if (a.id !== p.id) continue;
          const u = (this.time - a.start) / a.dur;
          const out = smooth(clamp01(u / 0.35)) * (1 - smooth(clamp01((u - 0.7) / 0.3)));
          const d = a.dist * out * this.ambientGate;
          const curl = a.curl * Math.sin(u * Math.PI * 2) * out;
          tx2 += a.dx * d - a.dy * curl;
          ty2 += a.dy * d + a.dx * curl;
          wandering = true;
        }
      }
      // Wandering dots fade as they get farther from the body.
      const away = Math.hypot(p.x - c.x, p.y - c.y);
      const fadeTarget = wandering ? 1 - smooth(clamp01((away - 0.9) / 1.2)) * 0.92 : 1;
      p.fade += (fadeTarget - p.fade) * Math.min(1, dt * 12);

      if (swirl !== 0) {
        const rx = p.x - c.x;
        const ry = p.y - c.y;
        p.vx += -ry * swirl * dt * 6;
        p.vy += rx * swirl * dt * 6;
      }

      let isBall = false;
      if (this.tuner && p.id === this.ballId && this.perf.intent.kind === 'tune') {
        // The tuner's needle: one bright dot above the note, left when flat, right when sharp.
        const at = needlePoint(this.tuner.cents);
        tx2 = at.x;
        ty2 = at.y;
        isBall = true;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        p.lum += ((this.tuner.inTune ? 3.2 : 2.2) - p.lum) * Math.min(1, dt * 8);
      } else if (ticks?.has(p.id)) {
        // A tick of the tuner's scale: held still and a little dim, so the needle reads against it.
        const tk = ticks.get(p.id)!;
        const at = needlePoint(tk.cents);
        tx2 = at.x;
        ty2 = at.y + tk.dy;
        isBall = true;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        p.fade = 1;
        p.lum += ((tk.cents === 0 ? 1.5 : 0.75) - p.lum) * Math.min(1, dt * 8);
      } else if (this.ball && p.id === this.ballId) {
        const b = this.ball === 'carried' ? { x: c.x, y: c.y - 1.25 } : this.ball;
        tx2 = b.x;
        ty2 = b.y;
        isBall = true;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        p.fade = 1;
        p.lum += (2.6 - p.lum) * Math.min(1, dt * 8);
      } else if (toy > 0 && p.id === this.ballId) {
        tx2 = lerp(tx2, this.toyAt.x, toy);
        ty2 = lerp(ty2, this.toyAt.y, toy);
        isBall = toy > 0.5;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10) * toy;
        p.fade = lerp(p.fade, 1, toy);
        p.lum += (2 - p.lum) * Math.min(1, dt * 8) * toy;
      }
      // Leaving, gone or arriving wins over everything else the dot might be doing.
      let streaming = false;
      if (this.transit) {
        const at = this.transitSpot(p.id, tx2, ty2, reduced);
        tx2 = at.x;
        ty2 = at.y;
        streaming = !reduced;
        p.fade = at.fade;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        if (at.note > 0) p.lum += (2.2 * at.note + p.lum * (1 - at.note) - p.lum) * Math.min(1, dt * 12);
      }
      // Leaders are snappier, so they visibly go first and the rest chase.
      // The limb's leader darts (snappy); its school follows on looser springs.
      const limbStiff = limbDot ? 1 + limbK * (limbDot[1] === 0 ? 1.6 : 1.2) : 1;
      const w = w0 * p.stiffness * (leader >= 0 ? 1 + travel : 1) * (juggled ? 2.2 : 1) * (isBall ? 4 : 1) * (streaming ? 2.6 : 1) * limbStiff;
      p.vx += (w * w * (tx2 - p.x) - 2 * z0 * w * p.vx) * dt;
      p.vy += (w * w * (ty2 - p.y) - 2 * z0 * w * p.vy) * dt;
      if (jitter > 0) {
        p.vx += (this.rng.next() - 0.5) * jitter * 40 * dt;
        p.vy += (this.rng.next() - 0.5) * jitter * 40 * dt;
      }
      if (vFizz > 0.01) {
        p.vx += (this.rng.next() - 0.5) * vFizz * 70 * dt;
        p.vy += (this.rng.next() - 0.5) * vFizz * 70 * dt;
      }
      if (onset && !reduced) {
        // Each syllable's attack pushes the swarm outward a touch.
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        const kick = 0.9 * (0.4 + vf.level);
        p.vx += (dx / d) * kick;
        p.vy += (dy / d) * kick;
      }
      if (burst) {
        // Bursting out of the hand: outward from the centre, each dot a little differently.
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        const d = Math.hypot(dx, dy);
        const a = d > 1e-4 ? Math.atan2(dy, dx) : hash01(p.id, 7) * TAU;
        const kick = (reduced ? 1.2 : 9) * (0.6 + 0.8 * hash01(p.id, burstSeed)); // ~1.2× its size at the peak; 12 reads as an explosion
        p.vx += Math.cos(a) * kick;
        p.vy += Math.sin(a) * kick;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  /** Edge dots that may slip out of a closed hand (deterministic for the grasp). */
  private enclosureStrays(): number[] {
    const rng = createRng((hash(this.perf.intent.requestId) ^ this.seed) >>> 0);
    const edge = this.particles.filter((p) => Math.hypot(p.hx, p.hy) > 0.55).map((p) => p.id);
    const pool: number[] = [];
    while (edge.length && pool.length < 14) pool.push(edge.splice(Math.floor(rng.next() * edge.length), 1)[0]!);
    return pool;
  }

  /**
   * Which strays are slipping out right now, which way, and how far (0..1). A few slots each
   * run attempts of their own lengths, with pauses, a different dot and direction each time,
   * and now and then a near-escape, so it never repeats the same move (director rule, 2026-12-11).
   */
  private leakingStrays(reduced: boolean): Map<number, { dx: number; dy: number; out: number; wiggle: number }> {
    const e = this.enclosure!;
    const out = new Map<number, { dx: number; dy: number; out: number; wiggle: number }>();
    const slots = reduced ? 1 : 3;
    const elapsed = this.time - e.start;
    const len = (s: number, k: number) => (1.1 + 1.4 * hash01(e.seed ^ (s * 7919), k * 3 + 1)) * (reduced ? 1.8 : 1);
    for (let s = 0; s < slots; s++) {
      let u = elapsed - (0.35 + s * 0.55); // the first tries come a moment after the hand closes
      if (u < 0) continue;
      let k = 0;
      while (u > len(s, k) && k < 1000) {
        u -= len(s, k);
        k++;
      }
      const ph = u / len(s, k) / 0.72; // out and back in the first 72%, then a pause
      if (ph >= 1) continue;
      const r1 = hash01(e.seed ^ (s * 104729), k * 3);
      const r2 = hash01(e.seed ^ (s * 15485863), k * 3 + 2);
      const id = e.pool[Math.floor(r1 * e.pool.length)];
      if (id === undefined || out.has(id)) continue;
      const far = r2 < 0.18 ? 1 : 0.5 + 0.2 * r2; // now and then it nearly gets away
      const o = smooth(clamp01(ph / 0.45)) * (1 - smooth(clamp01((ph - 0.6) / 0.4)));
      const ang = r2 * TAU * 5.3 + r1 * TAU;
      out.set(id, { dx: Math.cos(ang), dy: Math.sin(ang), out: o * far * (reduced ? 0.6 : 1), wiggle: reduced ? 0 : Math.sin(this.time * (9 + 5 * r1) + s * 2) });
    }
    return out;
  }

  private currentPose(): Pose {
    const intent = this.perf.intent;
    const elapsed = this.time - this.perf.startedAt;
    const progress = intent.durationMs ? clamp01((elapsed * 1000) / intent.durationMs) : null;
    const focus = this.focusWorld;
    const pose = performPose({
      intent,
      elapsed,
      progress,
      focus,
      strayDir: this.perf.strayDir,
      variation: this.perf.variation,
      seed: this.seed,
      activity: this.tuning.reducedMotion ? this.tuning.activity * 0.4 : this.tuning.activity,
      audio: this.audio,
      beats: this.beats,
      tuner: this.tuner,
    });
    return blendPose(this.perf.from, pose, smooth(elapsed / CROSSFADE_S));
  }

  private newPerformance(intent: ExpressionIntent): Performance {
    const strayRng = createRng(hash(intent.requestId) ^ this.seed);
    const angle = strayRng.range(-Math.PI, Math.PI);
    // Escapes run sideways (a chase across the stage reads better than up/down).
    const strayDir =
      intent.variant === 'escape'
        ? { x: angle < 0 ? -0.97 : 0.97, y: Math.sin(angle) * 0.25 }
        : { x: Math.cos(angle), y: Math.sin(angle) * 0.6 };
    // Start every performance with the lean within ±π so blends never unwind a spin.
    const turns = Math.round(this.tilt / TAU);
    this.tilt -= turns * TAU;
    const from = { ...this.lastPose, tilt: this.lastPose.tilt - turns * TAU };
    while (from.tilt > Math.PI) from.tilt -= TAU;
    while (from.tilt < -Math.PI) from.tilt += TAU;
    return {
      intent,
      startedAt: this.time,
      from,
      variation: hash01(hash(intent.requestId), this.seed),
      ...this.resultDots(intent),
      scouts: this.pickScouts(intent.focus),
      strayId: this.pickEdgeParticle(strayDir),
      strayDir,
    };
  }

  // ── construction & formations ────────────────────────────────────────────

  private build(): void {
    if (this.transit?.mode !== 'gone') this.transit = null;
    const n = Math.round(this.tuning.density);
    const rng = createRng(this.seed).fork(3);
    const parts: Particle[] = [];
    for (let id = 0; id < n; id++) {
      // Soft teardrop: a little narrower on top, rounder at the bottom.
      let hx = 0;
      let hy = 0;
      for (let tries = 0; tries < 50; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = Math.pow(rng.next(), 0.78); // >0.5 concentrates toward the core
        hx = Math.cos(a) * r;
        hy = Math.sin(a) * r * 1.06;
        const widthAtY = 0.92 * (1 + 0.16 * hy);
        if ((hx / widthAtY) ** 2 + (hy / 1.06) ** 2 <= 1) break;
      }
      const prev = this.particles[id];
      const size = rng.range(0.7, 1.2) * (1.15 - 0.25 * Math.hypot(hx, hy));
      // Depth fills the ball behind/in front of the disc point (hashed: doesn't disturb the rng stream).
      const half = Math.sqrt(Math.max(0, 1 - (hx / 0.95) ** 2 - (hy / 1.06) ** 2)) * 0.95;
      const hz = (2 * hash01(id, this.seed ^ 0x5bd1) - 1) * half;
      parts.push({
        id,
        hx,
        hy,
        hz,
        depth: prev?.depth ?? hz,
        x: prev?.x ?? hx * 0.6,
        y: prev?.y ?? hy * 0.5 + 0.4,
        vx: prev?.vx ?? 0,
        vy: prev?.vy ?? 0,
        size,
        glow: rng.range(0.6, 1),
        phase: rng.range(0, Math.PI * 2),
        freq: rng.range(0.8, 2.4),
        stiffness: rng.range(0.8, 1.2),
        accent: rng.next() < 0.08,
        vis: prev?.vis ?? 1,
        lum: prev?.lum ?? 1,
        lag: prev?.lag ?? 0,
        spark: 0,
        fade: prev?.fade ?? 1,
      });
    }
    this.particles = parts;
    this.signCache = null;
    this.faceAssign.clear();
    this.puffIds = [...parts].sort((a, b) => a.hy - b.hy || a.id - b.id).slice(0, PUFF_COUNT).map((p) => p.id);
    // The ball is an accent dot near the top (a stable choice per body).
    const topDots = [...parts].sort((a, b) => a.hy - b.hy || a.id - b.id).slice(PUFF_COUNT, PUFF_COUNT + 12);
    this.ballId = (topDots.find((p) => p.accent) ?? topDots[0])?.id ?? -1;
    this.glass = null;
    this.nestRoles = null;
    this.nestHold = 0;
    this.formationRoles = null;
    this.orbitIds = null;
    this.reachIds = [];
    this.finderIds = [];
    this.finderHops = [];
    this.tickRoles = null;
    this.markRoles = null;
    this.computeSpread();
    this.computeRingRank();
    this.perf = { ...this.perf, scouts: this.pickScouts(this.perf.intent.focus), strayId: this.pickEdgeParticle(this.perf.strayDir) };
  }

  /**
   * Spread: a larger body and a flatter radial distribution (inner dots pushed
   * outward), so dots sit further apart. Applied to home positions only.
   */
  private resultDots(intent: ExpressionIntent): { highlightId: number; alternateIds: number[] } {
    if (intent.kind !== 'discover' || intent.variant === 'none' || !this.particles.length) return { highlightId: -1, alternateIds: [] };
    const ref = intent.referenceId ?? intent.requestId;
    // From outside (research): one of the feelers that reached out comes back carrying it.
    // Otherwise the dot that holds this note, the same one every time.
    // (The finders searching the notes rush to that dot when it is found.)
    const outside = ref.startsWith('src-') && this.reachIds.length && this.time - this.reachSeenAt < 3;
    const highlightId = outside ? this.reachIds[hash(ref) % this.reachIds.length]! : this.nearCentre(hash(ref), 0.75);
    const alternateIds: number[] = [];
    for (let i = 0; alternateIds.length < Math.min(intent.alternates ?? 0, 5) && i < 40; i++) {
      const id = this.nearCentre(hash(`${ref}#${i}`), 0.95);
      if (id !== highlightId && !alternateIds.includes(id)) alternateIds.push(id);
    }
    return { highlightId, alternateIds };
  }

  /** A stable, roughly central particle for a result id (central so the zoom stays on-screen). */
  private nearCentre(h: number, within = 0.5): number {
    const inner = this.particles.filter((p) => Math.hypot(p.hx, p.hy) < within);
    const pool = inner.length ? inner : this.particles;
    return pool[h % pool.length]!.id;
  }

  private computeRingRank(): void {
    const order = [...this.particles].sort((a, b) => Math.atan2(a.hy, a.hx) - Math.atan2(b.hy, b.hx) || a.id - b.id);
    this.ringRank = new Float64Array(this.particles.length);
    order.forEach((p, i) => (this.ringRank[p.id] = i));
  }

  private computeSpread(): void {
    const s = this.tuning.spread;
    const scale = lerp(0.9, 1.35, s);
    const gamma = lerp(1.15, 0.65, s);
    this.spreadFactor = new Float64Array(this.particles.length);
    for (const p of this.particles) {
      const r = Math.max(Math.hypot(p.hx, p.hy), 0.04);
      this.spreadFactor[p.id] = scale * r ** (gamma - 1);
    }
  }

  /**
   * Map particle ids → figure dot positions, reusing the mapping while the
   * figure is unchanged. A figure key is sign text, or "#<symbol>".
   * Particles the figure doesn't need are mapped onto a nearby figure dot to hide.
   */
  /** Where a sign's origin goes: the surface's middle, or right-aligned under the resting spot. */
  private signOrigin(sign: { assign: Map<number, Point>; pitch: number }): { x: number; y: number } {
    if (this.signPlacement === 'center') return { x: 0, y: 0 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of sign.assign.values()) {
      lo = Math.min(lo, t.x);
      hi = Math.max(hi, t.x);
    }
    if (!Number.isFinite(lo)) return { x: this.rest.x, y: this.rest.y };
    const half = this.view.w / 2 - 0.4;
    // Right edge level with the ball's right edge; then pulled back inside the surface if need be.
    let x = this.rest.x + 0.9 - hi * sign.pitch;
    x = Math.min(x, half - hi * sign.pitch);
    x = Math.max(x, -half - lo * sign.pitch);
    return { x, y: this.rest.y };
  }

  private signAssignment(key: string): { assign: Map<number, Point>; hidden: Map<number, Point>; pitch: number } {
    if (this.signCache?.text === key) return this.signCache;
    const id = key.startsWith('#') ? key.slice(1) : null;
    const symbol = id && isFigureId(id) ? id : null;
    // "big:" signs (the tuner's note) are drawn at double size, each font dot a 2×2 cluster.
    const big = key.startsWith('big:');
    let dots = symbol
      ? symbolPoints(symbol)
      : big
        ? textDots(key.slice(4)).flatMap((d) => [0, 1].flatMap((ix) => [0, 1].map((iy) => ({ x: d.x * 2 + ix - 0.5, y: d.y * 2 + iy - 0.5 }))))
        : textDots(key);
    const budget = Math.floor(this.particles.length * 0.8);
    // Too many dots for double size (a long fact, a small swarm): normal size reads better than gaps.
    if (big && !symbol && dots.length > budget) dots = textDots(key.slice(4));
    if (dots.length > budget) dots = dots.filter((_, i) => i % Math.ceil(dots.length / budget) === 0);
    // Sweep assignment: particles ordered left→right take dots ordered left→right,
    // so each travels a short, readable path.
    const sortedDots = [...dots].sort((a, b) => a.x - b.x || a.y - b.y);
    const byX = [...this.particles].sort((a, b) => a.hx - b.hx || a.id - b.id);
    const assign = new Map<number, Point>();
    sortedDots.forEach((dot, i) => {
      const idx = Math.floor(((i + 0.5) * byX.length) / sortedDots.length);
      const p = byX[Math.min(idx, byX.length - 1)]!;
      if (!assign.has(p.id)) assign.set(p.id, dot);
    });
    const hidden = new Map<number, Point>();
    if (sortedDots.length) {
      const rest = byX.filter((p) => !assign.has(p.id));
      rest.forEach((p, i) => {
        hidden.set(p.id, sortedDots[Math.min(sortedDots.length - 1, Math.floor(((i + 0.5) * sortedDots.length) / rest.length))]!);
      });
    }
    let pitch = 1;
    if (!symbol) {
      // Shrink the dot pitch so the sign fits within 90% of the surface width.
      const span = dots.length ? Math.max(...dots.map((d) => d.x)) - Math.min(...dots.map((d) => d.x)) + 1 : 1;
      pitch = Math.min(SIGN_PITCH, (this.view.w * 0.9) / span);
    }
    this.signCache = { text: key, assign, hidden, pitch };
    return this.signCache;
  }

  /** Chill music's orbiters: the outermost dots by home radius (stable per body). */
  private orbiters(): Set<number> {
    if (this.orbitIds) return this.orbitIds;
    const byR = [...this.particles].sort((a, b) => Math.hypot(b.hx, b.hy) - Math.hypot(a.hx, a.hy) || a.id - b.id);
    this.orbitIds = new Set(byR.slice(0, Math.round(byR.length * ORBIT_SHARE)).map((p) => p.id));
    this.orbitIds.delete(this.ballId);
    return this.orbitIds;
  }

  /**
   * Tick dots for the tuner's scale, taken from the dots the note sign tucks away (never from the
   * note itself or the needle), the highest first, so they travel a short way up. Rebuilt when the
   * note changes. With too few spare dots, the outer ticks are left out first.
   */
  private tunerTicks(sign: { assign: Map<number, Point>; hidden: Map<number, Point> }): Map<number, { cents: number; dy: number }> {
    const key = this.signCache?.text ?? '';
    if (this.tickRoles && this.tickSign === key) return this.tickRoles;
    const spare = [...sign.hidden.keys()]
      .filter((id) => id !== this.ballId)
      .map((id) => this.particles[id]!)
      .sort((a, b) => a.hy - b.hy || a.id - b.id);
    // TUNER_TICKS lists the most important ticks first; the leftmost chosen dots take the leftmost ticks.
    const ordered = TUNER_TICKS.slice(0, spare.length).sort((a, b) => a.cents - b.cents || a.dy - b.dy);
    const chosen = spare.slice(0, ordered.length).sort((a, b) => a.hx - b.hx || a.id - b.id);
    const out = new Map<number, { cents: number; dy: number }>();
    chosen.forEach((p, i) => out.set(p.id, ordered[i]!));
    this.tickRoles = out;
    this.tickSign = key;
    return out;
  }

  /** Dot roles for the hourglass: frame dots nearest their spots, sand by height, a few for the trickle. */
  private hourglassRoles(): NonNullable<MoteBody['glass']> {
    if (this.glass) return this.glass;
    const layout = hourglassLayout(this.particles.length);
    const free = new Set(this.particles.map((p) => p.id));
    const frame = new Map<number, number>();
    layout.frame.forEach((pt, i) => {
      let best = -1;
      let bestD = Infinity;
      for (const id of free) {
        const p = this.particles[id]!;
        const d = (p.hx - pt.x * 0.8) ** 2 + (p.hy - pt.y * 0.8) ** 2;
        if (d < bestD) {
          bestD = d;
          best = id;
        }
      }
      if (best >= 0) {
        frame.set(best, i);
        free.delete(best);
      }
    });
    const rest = [...free].sort((a, b) => this.particles[a]!.hy - this.particles[b]!.hy || a - b);
    // Sand: the lowest dots are the first to stay (top of the list drains first).
    const sandIds = rest.slice(0, layout.sand).reverse();
    const stream = rest.slice(layout.sand, layout.sand + STREAM_DOTS);
    this.glass = { layout, frame, sand: new Map(sandIds.map((id, i) => [id, i])), stream: new Map(stream.map((id, i) => [id, i])) };
    return this.glass;
  }

  private pickScouts(focus?: FocusPoint): number[] {
    if (!this.particles.length) return [];
    const fx = focus ? (focus.x - 0.5) * this.view.w : 1;
    const fy = focus ? (focus.y - 0.5) * this.view.h : 0;
    const d = Math.hypot(fx, fy) || 1;
    return [...this.particles]
      .sort((a, b) => (b.hx * fx + b.hy * fy) / d - (a.hx * fx + a.hy * fy) / d || a.id - b.id)
      .slice(0, SCOUT_COUNT)
      .map((p) => p.id);
  }

  /** Finders: dots spread around the middle of the body, one per direction (stable per body). */
  private pickFinders(): number[] {
    const out: number[] = [];
    for (let k = 0; k < FINDER_COUNT; k++) {
      const a = (k / FINDER_COUNT) * TAU + 0.3;
      let best = -1;
      let bestScore = -Infinity;
      for (const p of this.particles) {
        const r = Math.hypot(p.hx, p.hy);
        if (r < 0.2 || r > 0.75 || out.includes(p.id) || p.id === this.ballId) continue;
        const s = (p.hx * Math.cos(a) + p.hy * Math.sin(a)) / r - Math.abs(r - 0.45);
        if (s > bestScore) {
          bestScore = s;
          best = p.id;
        }
      }
      if (best >= 0) out.push(best);
    }
    return out;
  }

  /**
   * Advance each finder along its hops (deterministic: time, seed and finder index) and return
   * where each one is, from the centre. A hop travels for the first part, then rests on the spot
   * it is checking. Each next spot is a dot a moderate step away, so finders roam the body.
   */
  private stepFinders(reduced: boolean): { x: number; y: number }[] {
    const n = this.particles.length;
    // Where a dot is, from the centre: its home in the resting ball or, while Mote is a 3D
    // object (the brain, searching its notes), its place on the turning object.
    const objAmt = this.objPlace.size ? smooth(this.obj3dAmt) : 0;
    const spot = (id: number) => {
      const q = this.particles[id]!;
      const k = this.spreadFactor[id] ?? 1;
      const o = objAmt > 0 ? this.objPlace.get(id) : undefined;
      return o ? { x: lerp(q.hx * k, o.x, objAmt), y: lerp(q.hy * k, o.y, objAmt) } : { x: q.hx * k, y: q.hy * k };
    };
    // On the object, only its own dots are worth checking (spares are tucked away), and it is bigger.
    const onObject = (id: number) => objAmt < 0.5 || this.objPlace.has(id);
    const reachR = objAmt > 0.5 ? 2.2 : 1.05;
    const hopLen = FINDER_HOP_S * (reduced ? 1.8 : 1);
    return this.finderIds.map((id, k) => {
      const period = hopLen * (0.85 + 0.3 * hash01(k, this.seed ^ 0x51d));
      const tau = this.time - this.findersStart + (k / Math.max(1, this.finderIds.length)) * period;
      const hop = Math.floor(tau / period);
      let h = this.finderHops[k];
      if (!h) h = this.finderHops[k] = { fromId: id, toId: id, n: hop - 1 };
      while (h.n < hop) {
        // Leave from where it was heading; pick the next spot: the candidate nearest a stride away.
        const from = spot(h.toId);
        let best = h.toId;
        let bestErr = Infinity;
        for (let c = 0; c < 6; c++) {
          const cand = Math.floor(hash01(h.n * 6 + c + 1, (this.seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0) * n) % n;
          const s = spot(cand);
          const err = Math.abs(Math.hypot(s.x - from.x, s.y - from.y) - (reduced ? 0.25 : 0.45));
          if (err < bestErr && Math.hypot(s.x, s.y) < reachR && onObject(cand)) {
            bestErr = err;
            best = cand;
          }
        }
        h.fromId = h.toId;
        h.toId = best;
        h.n++;
      }
      const u = smooth(Math.min(1, (tau / period - hop) / FINDER_TRAVEL));
      const from = spot(h.fromId);
      const to = spot(h.toId);
      return { x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u) };
    });
  }

  /** The spots finders are checking right now: lit while a finder rests there, fading as it leaves. */
  private finderSparks(): Map<number, number> {
    const out = new Map<number, number>();
    const amt = this.lastPose.finders;
    const hopLen = FINDER_HOP_S * (this.tuning.reducedMotion ? 1.8 : 1);
    this.finderIds.forEach((_, k) => {
      const h = this.finderHops[k];
      if (!h) return;
      const period = hopLen * (0.85 + 0.3 * hash01(k, this.seed ^ 0x51d));
      const tau = this.time - this.findersStart + (k / Math.max(1, this.finderIds.length)) * period;
      const u = tau / period - Math.floor(tau / period);
      const resting = u < FINDER_TRAVEL ? 0 : Math.sin(((u - FINDER_TRAVEL) / (1 - FINDER_TRAVEL)) * Math.PI);
      const v = 0.8 * amt * resting;
      if (v > (out.get(h.toId) ?? 0)) out.set(h.toId, v);
    });
    return out;
  }

  /** Feelers: edge dots spread around the body, starting up and to the sides (stable per body). */
  private pickReachers(): number[] {
    const out: number[] = [];
    for (let k = 0; k < REACH_COUNT; k++) {
      const a = -Math.PI / 2 + ((k + 0.5) / REACH_COUNT - 0.5) * Math.PI * 1.6;
      const id = this.pickEdgeParticle({ x: Math.cos(a), y: Math.sin(a) });
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  private pickEdgeParticle(dir: { x: number; y: number }): number {
    let best = 0;
    let bestScore = -Infinity;
    for (const p of this.particles) {
      const s = p.hx * dir.x + p.hy * dir.y;
      if (s > bestScore) {
        bestScore = s;
        best = p.id;
      }
    }
    return best;
  }
}

function nearestAssignment(parts: Particle[], spots: Point[]): Map<number, Point> {
  const used = new Set<number>();
  const out = new Map<number, Point>();
  for (const spot of spots) {
    let best: Particle | null = null;
    let bestD = Infinity;
    for (const p of parts) {
      if (used.has(p.id)) continue;
      const d = (p.hx - spot.x) ** 2 + (p.hy - spot.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) {
      used.add(best.id);
      out.set(best.id, spot);
    }
  }
  return out;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A limb of the swimming stroke: a leader and its school, out for one reach and pull. */
interface Limb {
  /** 0..1 through its stroke, and the stroke's length (s). */
  u: number;
  dur: number;
  /** Direction from straight ahead (radians; + is down), how far it reaches (× STROKE.reach), and which way it curls. */
  angle: number;
  scale: number;
  side: number;
  /** Where its ripple starts. */
  phase: number;
  leader: number;
  followers: number[];
  /** Each school dot's place: along the limb (0 tip … 1 base) and across it (−1 … 1). */
  slots: Array<{ f: number; o: number }>;
  grip: { x: number; y: number } | null;
  env: number;
  target: { x: number; y: number };
  edge: { x: number; y: number };
  path: Array<{ x: number; y: number }>;
}

/** Ease out with a small overshoot: a cartoon reach that goes a touch too far and settles. */
function easeOutBack(t: number): number {
  const k = 1.4;
  const x = clamp01(t) - 1;
  return 1 + (k + 1) * x * x * x + k * x * x;
}
