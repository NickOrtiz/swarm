import { createRng, type Embodiment, type ExpressionIntent, type FocusPoint, type Formation, type FormationSlot, type Rng } from '../../../core';
import { blendPose, clamp01, hash01, NEUTRAL, performPose, smooth, type Pose } from '../expressions/performances';
import type { AudioFeatures, AudioReactive } from '../../../perception/audio';
import { DEFAULT_TUNING, type MoteTuning } from '../tuning';
import { textDots, type Point } from './font';
import { isFigureId, symbolPoints } from './symbols';
import { SYMBOLS, type SymbolId } from '../../../core';
import type { Utterance } from '../../../communication/sound';
import { sampleTrack, voiceTrack, type VoiceFrame, type VoiceTrack } from '../voice/motion';
import { hourglassLayout, sandAbove, sandSlot, streamPoint, STREAM_DOTS, type HourglassLayout } from './hourglass';

/** A point on the presentation surface, normalized (0..1, y down). */
export interface SurfacePoint {
  x: number;
  y: number;
}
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
const SIGN_PITCH = 0.13;
const SIGN_Y = -0.35;
const SCOUT_COUNT = 4;
const PUFF_COUNT = 3;
const TAU = Math.PI * 2;
const SMILE_SPOTS: Point[] = [
  ...Array.from({ length: 11 }, (_, i) => {
    const x = -0.42 + (0.84 * i) / 10;
    return { x, y: 0.18 + 0.2 * (1 - (x / 0.42) ** 2) };
  }),
  { x: -0.3, y: -0.28 },
  { x: -0.34, y: -0.22 },
  { x: 0.3, y: -0.28 },
  { x: 0.34, y: -0.22 },
];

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
  /** Sim time, seconds. */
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
  private trailAt(lagS: number): void {
    const steps = Math.min(TRAIL_N - 2, Math.max(0, lagS / FIXED_DT));
    const i0 = Math.floor(steps);
    const f = steps - i0;
    const a = (this.trailHead - i0 + TRAIL_N) % TRAIL_N;
    const b = (a - 1 + TRAIL_N) % TRAIL_N;
    this.anchor.x = this.trailX[a]! + (this.trailX[b]! - this.trailX[a]!) * f;
    this.anchor.y = this.trailY[a]! + (this.trailY[b]! - this.trailY[a]!) * f;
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
        .filter((p) => p.vis > 0.5)
        .sort((a, b) => b.hx * d.x + b.hy * d.y - (a.hx * d.x + a.hy * d.y) || a.id - b.id)
        .slice(0, 8);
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
  private view = { w: 16, h: 10 };
  private accumulator = 0;
  private signCache: { text: string; assign: Map<number, Point>; hidden: Map<number, Point>; pitch: number } | null = null;
  private smileAssign: Map<number, Point> = new Map();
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
  /** The ball (one of Mote's own dots) for catch: a world point, or riding on top of the body. */
  private ball: { x: number; y: number } | 'carried' | null = null;
  private ballId = -1;
  /** Hourglass: the host's timer progress, and the dot roles for the current particle count. */
  private timerProgress = 0;
  private glass: { layout: HourglassLayout; frame: Map<number, number>; sand: Map<number, number>; stream: Map<number, number> } | null = null;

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

  /** The tuner's needle dot (for renderers and tests), or -1. */
  get needleParticle(): number {
    return this.tuner && this.perf.intent.kind === 'tune' ? this.ballId : -1;
  }

  /** The particle playing the ball (for renderers and tests), or -1. */
  get ballParticle(): number {
    return this.ball ? this.ballId : -1;
  }

  private tuner: { label: string; cents: number; inTune: boolean } | null = null;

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
  get formationGlow(): readonly [number, number, number] | null {
    return this.formation && this.formationAmt > 0.01 ? this.formation.glow : null;
  }

  private formationSlots(): Map<number, FormationSlot> | null {
    if (!this.formation) return null;
    if (this.formationRoles) return this.formationRoles;
    const slots = this.formation.slots(this.particles.length).slice(0, this.particles.length);
    // Ring dots (dim, outermost) go to the particles nearest them; the centre is filled from what's left.
    this.formationRoles = nearestAssignment(this.particles, slots) as Map<number, FormationSlot>;
    return this.formationRoles;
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

  setFocus(focus: FocusPoint | null): void {
    this.focusWorld = focus ? { x: (focus.x - 0.5) * this.view.w, y: (focus.y - 0.5) * this.view.h } : null;
  }

  dispose(): void {
    this.disposed = true;
    this.particles = [];
  }

  // ── configuration ────────────────────────────────────────────────────────

  setViewport(widthPx: number, heightPx: number): void {
    const u = unitPx(widthPx, heightPx);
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
    const pose = this.currentPose();
    this.lastPose = pose;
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
    const tx = pose.ox * motionScale;
    // A high note lifts the body a little; a low one settles it.
    const ty = pose.oy * motionScale - 0.22 * vf.pitch * vf.level * vm;
    const c = this.center;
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
      const gx = tr ? tr.x + tx * 0.3 : tx;
      const gy = tr ? tr.y + ty * 0.3 : ty;
      c.vx += (wt * wt * (gx - c.x) - 2 * zt * wt * c.vx) * dt;
      c.vy += (wt * wt * (gy - c.y) - 2 * zt * wt * c.vy) * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
    }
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
    const smileAmt = pose.smile * (reduced ? 0.6 : 1);
    const scouts = this.perf.scouts;
    const n = this.particles.length;
    // Camera: zoom toward the highlighted result dot (much gentler with reduced motion).
    const zoomTarget = reduced ? 1 + (pose.zoom - 1) * 0.06 : pose.zoom;
    this.camera.zoom += (zoomTarget - this.camera.zoom) * Math.min(1, dt * 5);
    const hp = this.particles[this.highlightId];
    if (hp) this.focus = { x: hp.x, y: hp.y };
    const w = this.camera.zoom > 1.001 ? Math.min(1, (this.camera.zoom - 1) / 1.5) : 0;
    this.camera.x = this.focus.x * w;
    this.camera.y = this.focus.y * w;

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

      if (smileAmt > 0) {
        const spot = this.smileAssign.get(p.id);
        if (spot) {
          lx = lerp(lx, spot.x, smileAmt);
          ly = lerp(ly, spot.y, smileAmt);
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
          lagTarget = MAX_LAG_S * trail * (0.12 + 0.88 * back ** 1.3) * (0.85 + 0.3 * (p.phase / TAU)) * travel;
        }
      }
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

      let visTarget = 1;
      if (sign) {
        const dot = sign.assign.get(p.id);
        const tuck = dot ? undefined : sign.hidden.get(p.id);
        const target = dot ?? tuck;
        if (target) {
          // Staggered cascade so the figure forms from left to right, not all at once.
          const stagger = clamp01((pose.sign - ((target.x * sign.pitch) / 6 + 0.5) * 0.25) / 0.75);
          const amount = smooth(stagger);
          tx2 = lerp(tx2, target.x * sign.pitch, amount);
          ty2 = lerp(ty2, SIGN_Y + target.y * sign.pitch, amount);
          // Dots the figure doesn't need tuck in behind a figure dot and fade out.
          if (tuck) visTarget = 1 - amount;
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
      if (p.id === this.perf.highlightId && (pose.highlight > 0 || pose.highlightPull > 0)) {
        tx2 = lerp(tx2, c.x, pose.highlightPull);
        ty2 = lerp(ty2, c.y - 0.1, pose.highlightPull);
        lumTarget = 1 + 1.5 * pose.highlight;
      } else if (pose.highlight > 0 && this.perf.alternateIds.includes(p.id)) {
        lumTarget = 1 + 0.4 * pose.highlight;
      } else if (pose.dim > 0) {
        lumTarget *= 1 - 0.65 * pose.dim;
      }
      if (vf.level > 0) lumTarget *= 1 + 0.35 * vf.level;
      if (roles) {
        const slot = roles.get(p.id);
        const fa = this.formationAmt;
        if (slot) {
          // A living figure, not a still image. Motion is gentle and much smaller with reduced motion;
          // the glow phases (light, not movement) stay.
          const t = this.time;
          const m = reduced ? 0.2 : 1;
          const r0 = Math.hypot(slot.x, slot.y);
          const a0 = Math.atan2(slot.y, slot.x);
          const ring = slot.pulse === 0; // bezel dots
          // Slow drift: the lens turns one way, the bezel the other; the whole figure breathes.
          const a = a0 + m * (ring ? -0.05 : 0.11) * t;
          // Louder: the lens widens a touch and the hot core opens up.
          const breathe = (1 + m * 0.018 * Math.sin(t * 0.8)) * (ring ? 1 : 1 + 0.07 * voice) * (r0 < 0.22 ? 1 + 0.6 * voice : 1);
          // Each dot also bobs on its own small orbit, so the figure never looks pinned.
          const bob = m * (ring ? 0.018 : 0.04) * (0.5 + 0.5 * slot.pulse);
          const px = r0 * breathe * Math.cos(a) + bob * Math.sin(t * (0.7 + hash01(p.id, 31) * 0.6) + p.id * 1.7);
          const py = r0 * breathe * Math.sin(a) + bob * Math.cos(t * (0.6 + hash01(p.id, 53) * 0.6) + p.id * 2.3);
          // Glow in phases: a slow overall swell (~5 s), ripples running out from the core,
          // and a glint travelling around the bezel.
          const swell = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / 5);
          const ripple = Math.sin(t * 1.9 - r0 * 5.5);
          const glint = Math.max(0, Math.cos(a0 - t * 0.7)) ** 14;
          // While speaking, the voice outweighs the idle phases.
          const idle = 1 - 0.6 * voice;
          const live = ring ? 1 + 1.1 * glint + 0.12 * swell + 0.4 * voice : (0.82 + 0.3 * swell * idle) * (1 + 0.2 * ripple * slot.pulse * idle);
          tx2 = lerp(tx2, c.x + px, fa);
          ty2 = lerp(ty2, c.y + py, fa);
          // Brighter as the voice gets louder: strongest at the core, the whole lens lifts a little.
          lumTarget = lerp(lumTarget, slot.lum * live * (1 + 1.8 * voice * slot.pulse + 0.3 * voice), fa);
        } else {
          visTarget = 1 - fa;
          p.vis += (visTarget - p.vis) * Math.min(1, dt * 10);
        }
      }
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
        const lean = Math.max(-1, Math.min(1, this.tuner.cents / 50));
        tx2 = lean * 1.7;
        ty2 = SIGN_Y - 1.75 + 0.25 * lean * lean;
        isBall = true;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        p.lum += ((this.tuner.inTune ? 3.2 : 2.2) - p.lum) * Math.min(1, dt * 8);
      } else if (this.ball && p.id === this.ballId) {
        const b = this.ball === 'carried' ? { x: c.x, y: c.y - 1.25 } : this.ball;
        tx2 = b.x;
        ty2 = b.y;
        isBall = true;
        p.vis += (1 - p.vis) * Math.min(1, dt * 10);
        p.fade = 1;
        p.lum += (2.6 - p.lum) * Math.min(1, dt * 8);
      }
      // Leaders are snappier, so they visibly go first and the rest chase.
      const w = w0 * p.stiffness * (leader >= 0 ? 1 + travel : 1) * (juggled ? 2.2 : 1) * (isBall ? 4 : 1);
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
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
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
        fade: prev?.fade ?? 1,
      });
    }
    this.particles = parts;
    this.signCache = null;
    this.smileAssign = nearestAssignment(parts, SMILE_SPOTS);
    this.puffIds = [...parts].sort((a, b) => a.hy - b.hy || a.id - b.id).slice(0, PUFF_COUNT).map((p) => p.id);
    // The ball is an accent dot near the top (a stable choice per body).
    const topDots = [...parts].sort((a, b) => a.hy - b.hy || a.id - b.id).slice(PUFF_COUNT, PUFF_COUNT + 12);
    this.ballId = (topDots.find((p) => p.accent) ?? topDots[0])?.id ?? -1;
    this.glass = null;
    this.formationRoles = null;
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
    const highlightId = this.nearCentre(hash(ref));
    const alternateIds: number[] = [];
    for (let i = 0; alternateIds.length < Math.min(intent.alternates ?? 0, 5) && i < 40; i++) {
      const id = this.nearCentre(hash(`${ref}#${i}`), 0.9);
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
