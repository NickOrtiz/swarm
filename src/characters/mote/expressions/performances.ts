import { hash01, isFaceSymbol, type ExpressionIntent, type FaceSymbol } from '../../../core';
import type { AudioFeatures } from '../../../perception/audio';

/**
 * Mote's performances: pure functions from (intent, time, context) to a Pose.
 * The particle body turns a Pose into per-particle targets and physics.
 * Keep these free of rendering and hidden state so they are easy to tune and test:
 * any "randomness" is a deterministic hash of the seed / request id.
 */
export interface Pose {
  /** Center-of-mass target offset from the anchor, world units (y down). */
  ox: number;
  oy: number;
  sx: number;
  sy: number;
  /** Lean, radians (positive = clockwise). May exceed ±π for spins; the body unwraps. */
  tilt: number;
  /** Tangential circulation speed (rad/s) around the center. */
  swirl: number;
  /** Random kick amplitude, 0..1 ("shake loose"). */
  jitter: number;
  /** Breathing depth multiplier. */
  breathe: number;
  breathPeriod: number;
  /** Multiplier on internal motion (energy). */
  liveliness: number;
  /** Global brightness 0..1. */
  brightness: number;
  /** 0..1 — how fully the sign text is formed. */
  sign: number;
  signText: string;
  /** 0..1 — a temporary face forms on the body (which face: `face`). */
  smile: number;
  face: FaceSymbol;
  /** 0..1 — how far scouts venture toward the focus. */
  scout: number;
  /** 0..1 — how far the stray particle has wandered. */
  stray: number;
  /** 0..1 — sleepy "snore bubbles" rising from the top. */
  puff: number;
  /** 0..1 — particles form a spinning loading ring. */
  ring: number;
  /** Ring rotation speed, rad/s. */
  ringSpin: number;
  /** 0..1 — one result dot lights up (retrieval). */
  highlight: number;
  /** 0..1 — the highlighted dot drifts to the centre of the body. */
  highlightPull: number;
  /** 0..1 — how much the other dots dim. */
  dim: number;
  /** Camera zoom toward the highlighted dot (1 = none). */
  zoom: number;
  /** 0..1 — three top dots are juggled above the body. */
  juggle: number;
  /** 0..1 — the dots form an hourglass whose sand follows the host's timer. */
  hourglass: number;
  /** 0..1 — the dots hand themselves over to a guest character's formation. */
  guest: number;
  /**
   * 0..1 — held inside a hand: the dots pack into a tight ball and go dark, a few strays wriggle
   * out between the fingers. Not crossfaded: the body smooths it itself (quick to burst out).
   */
  enclosed: number;
  /** 0..1 — jagged spikes burst out of the outline (heavy music); they re-form on each beat. */
  spikes: number;
  /** 0..1 — the outer dots leave as a slow, tilted ring around the body (chill music). */
  orbit: number;
  /** 0..1 — searching itself: a wave of light runs out through the dots and their links. */
  wave: number;
  /** 0..1 — reaching outward: a few feeler dots stretch out of the body (research outside the notes). */
  reach: number;
  /** 0..1 — finders: a handful of dots hop from spot to spot through the body, lighting each spot they check. */
  finders: number;
  /** 0..1 — the other finders (or feelers) rush to the dot that found it and circle it. */
  gather: number;
  /** 0..1 — the body divides into two smaller halves side by side (shadow boxing). */
  split: number;
  /** -1..1 — with `split`: which half lunges at the other (positive: the right one). */
  jab: number;
}

export const NEUTRAL: Pose = {
  ox: 0,
  oy: 0,
  sx: 1,
  sy: 1,
  tilt: 0,
  swirl: 0,
  jitter: 0,
  breathe: 1,
  breathPeriod: 4,
  liveliness: 1,
  brightness: 0.85,
  sign: 0,
  signText: '',
  smile: 0,
  face: 'smile',
  scout: 0,
  stray: 0,
  puff: 0,
  ring: 0,
  ringSpin: 0,
  highlight: 0,
  highlightPull: 0,
  dim: 0,
  zoom: 1,
  juggle: 0,
  hourglass: 0,
  guest: 0,
  enclosed: 0,
  spikes: 0,
  orbit: 0,
  wave: 0,
  reach: 0,
  finders: 0,
  gather: 0,
  split: 0,
  jab: 0,
};

export interface PerformanceContext {
  intent: ExpressionIntent;
  /** Seconds since the performance started. */
  elapsed: number;
  /** Progress 0..1 for transient intents (with durationMs), else null. */
  progress: number | null;
  /** Focus relative to the anchor, world units; null if none. */
  focus: { x: number; y: number } | null;
  /** Direction the stray particle wanders (unit vector). */
  strayDir: { x: number; y: number };
  /** 0..1 deterministic per-request variation (chooses silly variants). */
  variation: number;
  /** Body seed, for deterministic fidget schedules. */
  seed: number;
  /** 0..1 director control: how fidgety and bouncy Mote is at rest. */
  activity: number;
  /** Latest continuous audio features, if an audio source is running. */
  audio: AudioFeatures | null;
  /** Count of detected beats (onsets) so far; parity drives dance sways. */
  beats: number;
  /** Tuner: the note being heard (e.g. "A#"), how far off it is, and whether it's in tune. */
  tuner?: { label: string; cents: number; inTune: boolean } | null;
}

// ── easing & keyframes ─────────────────────────────────────────────────────

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (v: number) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Eased 0→1 over [a, b]. */
const seg = (p: number, a: number, b: number) => smooth((p - a) / (b - a));
/** Rise over [a,b], hold, fall over [c,d]. */
const envelope = (p: number, a: number, b: number, c: number, d: number) => seg(p, a, b) * (1 - seg(p, c, d));
const TAU = Math.PI * 2;

type Field = 'ox' | 'oy' | 'sx' | 'sy' | 'tilt' | 'jitter' | 'swirl' | 'brightness';
type Key = { p: number } & Partial<Record<Field, number>>;
const FIELDS: readonly Field[] = ['ox', 'oy', 'sx', 'sy', 'tilt', 'jitter', 'swirl', 'brightness'];

function track(p: number, keys: Key[], field: Field, fallback: number): number {
  let v = keys[0]![field] ?? fallback;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const av = a[field] ?? fallback;
    const bv = b[field] ?? fallback;
    if (p >= a.p && p <= b.p) return lerp(av, bv, smooth((p - a.p) / (b.p - a.p || 1)));
    if (p > b.p) v = bv;
  }
  return v;
}

/** Absolute keyframes: unspecified fields fall back to `base`. */
function keyframes(p: number, keys: Key[], base: Pose): Pose {
  const out = { ...base };
  for (const f of FIELDS) out[f] = track(p, keys, f, base[f]);
  return out;
}

/**
 * Additive keyframes: every value is a delta from `base` (scale deltas add to 1).
 * Unspecified fields are 0. Start and end keys should be empty so the move
 * blends in and out of whatever the base is doing.
 */
function addKeys(p: number, keys: Key[], base: Pose): Pose {
  const out = { ...base };
  for (const f of FIELDS) out[f] = base[f] + track(p, keys, f, 0);
  return out;
}

export { hash01 };

// ── idle: alive, bouncy, a little silly ────────────────────────────────────

interface Fidget {
  name: string;
  duration: number;
  keys: Key[];
}

/** Original idle fidgets. Additive on top of the idle bob. */
export const FIDGETS: readonly Fidget[] = [
  {
    name: 'hop',
    duration: 0.85,
    keys: [
      { p: 0 },
      { p: 0.2, sx: 0.16, sy: -0.2, oy: 0.1 },
      { p: 0.45, sx: -0.1, sy: 0.16, oy: -0.6 },
      { p: 0.7, sx: 0.18, sy: -0.2, oy: 0.06 },
      { p: 0.85, sx: -0.04, sy: 0.05 },
      { p: 1 },
    ],
  },
  {
    name: 'double-hop',
    duration: 1.3,
    keys: [
      { p: 0 },
      { p: 0.12, sx: 0.14, sy: -0.18, oy: 0.08 },
      { p: 0.28, sx: -0.08, sy: 0.12, oy: -0.45, tilt: -0.12 },
      { p: 0.42, sx: 0.16, sy: -0.18, oy: 0.05 },
      { p: 0.6, sx: -0.08, sy: 0.14, oy: -0.5, tilt: 0.12 },
      { p: 0.76, sx: 0.16, sy: -0.2, oy: 0.05 },
      { p: 1 },
    ],
  },
  {
    name: 'look-around',
    duration: 2.2,
    keys: [
      { p: 0 },
      { p: 0.18, tilt: -0.3, ox: -0.2, sx: 0.04 },
      { p: 0.42, tilt: -0.3, ox: -0.2, sx: 0.04 },
      { p: 0.6, tilt: 0.32, ox: 0.2, sx: 0.04 },
      { p: 0.82, tilt: 0.32, ox: 0.2, sx: 0.04 },
      { p: 1 },
    ],
  },
  {
    name: 'shimmy',
    duration: 1,
    keys: [
      { p: 0 },
      ...Array.from({ length: 8 }, (_, i) => ({
        p: 0.1 + i * 0.1,
        ox: (i % 2 ? 0.1 : -0.1) * (1 - i / 9),
        sx: (i % 2 ? 0.08 : -0.04) * (1 - i / 9),
        tilt: (i % 2 ? -0.1 : 0.1) * (1 - i / 9),
      })),
      { p: 1 },
    ],
  },
  {
    name: 'jelly',
    duration: 1.3,
    keys: [
      { p: 0 },
      { p: 0.12, sx: 0.22, sy: -0.2 },
      { p: 0.26, sx: -0.18, sy: 0.18 },
      { p: 0.4, sx: 0.13, sy: -0.12 },
      { p: 0.54, sx: -0.08, sy: 0.08 },
      { p: 0.68, sx: 0.04, sy: -0.04 },
      { p: 1 },
    ],
  },
  {
    name: 'spin',
    duration: 1.2,
    keys: [
      { p: 0 },
      { p: 0.15, sy: -0.12, sx: 0.1, oy: 0.06 },
      { p: 0.35, oy: -0.4, sy: 0.08 },
      { p: 0.75, tilt: TAU, oy: -0.3, swirl: 1.5 },
      { p: 0.88, tilt: TAU, sx: 0.12, sy: -0.12 },
      { p: 1, tilt: TAU },
    ],
  },
  {
    name: 'yawn-stretch',
    duration: 1.8,
    keys: [
      { p: 0 },
      { p: 0.35, sx: -0.15, sy: 0.35, oy: -0.25 },
      { p: 0.5, sx: -0.15, sy: 0.38, oy: -0.28, tilt: 0.08 },
      { p: 0.68, sx: 0.2, sy: -0.22, oy: 0.12 },
      { p: 0.82, sx: -0.04, sy: 0.04 },
      { p: 1 },
    ],
  },
  {
    // Ducks down low, peeks up on one side, then the other, then pops back.
    name: 'peek',
    duration: 2.1,
    keys: [
      { p: 0 },
      { p: 0.15, sx: 0.25, sy: -0.4, oy: 0.35 },
      { p: 0.35, sx: 0.2, sy: -0.3, oy: 0.28, ox: -0.25, tilt: -0.25 },
      { p: 0.55, sx: 0.2, sy: -0.3, oy: 0.28, ox: 0.25, tilt: 0.25 },
      { p: 0.75, sx: 0.25, sy: -0.4, oy: 0.35 },
      { p: 0.86, sx: -0.12, sy: 0.18, oy: -0.25 },
      { p: 1 },
    ],
  },
  {
    // Rolls over sideways like a ball and pops upright.
    name: 'tumble',
    duration: 1.5,
    keys: [
      { p: 0 },
      { p: 0.15, sx: 0.1, sy: -0.1, oy: 0.05 },
      { p: 0.7, ox: 0.6, tilt: TAU, oy: -0.1 },
      { p: 0.82, ox: 0.5, tilt: TAU, sx: 0.12, sy: -0.12 },
      { p: 1, tilt: TAU },
    ],
  },
  {
    // A quick full-body shiver.
    name: 'shiver',
    duration: 0.9,
    keys: [
      { p: 0 },
      ...Array.from({ length: 10 }, (_, i) => ({ p: 0.08 + i * 0.08, ox: (i % 2 ? 0.05 : -0.05) * (1 - i / 11), jitter: 1.2 * (1 - i / 11) })),
      { p: 1 },
    ],
  },
  {
    // Leans way over one way, then the other, like a stretch at a desk.
    name: 'side-stretch',
    duration: 2,
    keys: [
      { p: 0 },
      { p: 0.3, tilt: -0.55, sx: -0.1, sy: 0.18, ox: -0.12 },
      { p: 0.42, tilt: -0.6, sx: -0.1, sy: 0.2, ox: -0.12 },
      { p: 0.72, tilt: 0.55, sx: -0.1, sy: 0.18, ox: 0.12 },
      { p: 0.84, tilt: 0.6, sx: -0.1, sy: 0.2, ox: 0.12 },
      { p: 1 },
    ],
  },
  {
    // Big squash, then a tall springy "boing" with wobbly overshoot.
    name: 'boing',
    duration: 1.4,
    keys: [
      { p: 0 },
      { p: 0.2, sx: 0.35, sy: -0.4, oy: 0.25 },
      { p: 0.38, sx: -0.3, sy: 0.55, oy: -0.7 },
      { p: 0.55, sx: 0.2, sy: -0.2, oy: 0.05 },
      { p: 0.68, sx: -0.12, sy: 0.15 },
      { p: 0.8, sx: 0.06, sy: -0.06 },
      { p: 1 },
    ],
  },
  {
    name: 'melt-and-pop',
    duration: 1.9,
    keys: [
      { p: 0 },
      { p: 0.3, sx: 0.45, sy: -0.55, oy: 0.42 },
      { p: 0.55, sx: 0.48, sy: -0.58, oy: 0.44 },
      { p: 0.68, sx: -0.18, sy: 0.32, oy: -0.5 },
      { p: 0.82, sx: 0.1, sy: -0.1, oy: 0.04 },
      { p: 1 },
    ],
  },
];

/** Which fidget (if any) is playing `t` seconds into idle. Deterministic. */
export function fidgetAt(t: number, seed: number, activity: number): { fidget: Fidget; p: number } | null {
  if (activity < 0.05) return null;
  const meanGap = lerp(7, 1.2, activity);
  let start = 0.6;
  for (let k = 0; k < 10_000; k++) {
    start += meanGap * (0.5 + hash01(seed, k * 2));
    if (t < start) return null;
    const fidget = FIDGETS[Math.floor(hash01(seed, k * 2 + 1) * FIDGETS.length)]!;
    if (t < start + fidget.duration) return { fidget, p: (t - start) / fidget.duration };
    start += fidget.duration;
  }
  return null;
}

function idlePose(ctx: PerformanceContext): Pose {
  const t = ctx.elapsed;
  const a = ctx.activity;
  // Bouncing gently on its toes: a soft hop rhythm with squash at contact.
  const bob = Math.abs(Math.sin((Math.PI * t) / 0.8));
  const contact = 1 - bob;
  const base: Pose = {
    ...NEUTRAL,
    oy: -0.07 * a * bob,
    sx: 1 + 0.045 * a * contact ** 3,
    sy: 1 - 0.05 * a * contact ** 3 + 0.02 * a * bob,
    // Weight shifting from side to side, and a little drift.
    tilt: a * (0.11 * Math.sin(t * 0.9) + 0.04 * Math.sin(t * 2.3 + 1)),
    ox: a * 0.08 * Math.sin(t * 0.43),
    // Restless internal churn.
    swirl: a * 0.35 * Math.sin(t * 0.31),
    liveliness: 1 + 0.8 * a,
    brightness: 0.88,
  };
  const f = fidgetAt(t, ctx.seed, a);
  return f ? addKeys(f.p, f.fidget.keys, base) : base;
}

// ── performances ───────────────────────────────────────────────────────────

export function performPose(ctx: PerformanceContext): Pose {
  const { intent } = ctx;
  const p = ctx.progress ?? 0;
  switch (intent.kind) {
    case 'idle':
      return idlePose(ctx);
    case 'rest':
      return intent.variant === 'privacy'
        ? { ...NEUTRAL, sx: 0.5, sy: 0.5, oy: 0.2, breathe: 0, liveliness: 0, brightness: 0.28 }
        : {
            ...NEUTRAL,
            sx: 0.64 + 0.03 * Math.sin((TAU * ctx.elapsed) / 4.5),
            sy: 0.46 + 0.04 * Math.sin((TAU * ctx.elapsed) / 4.5),
            oy: 0.42,
            breathe: 0.6,
            breathPeriod: 4.5,
            liveliness: 0.15,
            brightness: 0.42,
            puff: seg(ctx.elapsed, 2, 4),
          };
    case 'wake':
      // Gather, expand, shake loose like a wet dog, happy hop, settle.
      return keyframes(
        p,
        [
          { p: 0, sx: 0.64, sy: 0.46, oy: 0.42, brightness: 0.45 },
          { p: 0.15, sx: 0.5, sy: 0.4, oy: 0.46, brightness: 0.6 },
          { p: 0.38, sx: 1.25, sy: 1.6, oy: -0.4, brightness: 1 },
          { p: 0.46, sx: 1.18, sy: 1.1, oy: -0.1, jitter: 0.9, tilt: 0.2 },
          { p: 0.54, sx: 1.16, sy: 1.06, jitter: 0.9, tilt: -0.2 },
          { p: 0.62, sx: 1.12, sy: 1.04, jitter: 0.7, tilt: 0.16 },
          { p: 0.7, sx: 1.04, sy: 0.98, jitter: 0.1, tilt: -0.05 },
          { p: 0.78, sx: 1.18, sy: 0.8, oy: 0.08 },
          { p: 0.87, sx: 0.9, sy: 1.15, oy: -0.45 },
          { p: 0.94, sx: 1.12, sy: 0.88, oy: 0.04 },
          { p: 1, sx: 1, sy: 1, oy: 0, jitter: 0, tilt: 0, brightness: 0.88 },
        ],
        NEUTRAL,
      );
    case 'notice':
      return noticePose(ctx);
    case 'music':
      return musicPose(ctx);
    case 'attend': {
      // Perk up: tall, tight, alert, a tiny excited quiver.
      const lean = ctx.focus ? towards(ctx.focus, 0.2) : { x: 0, y: -0.12 };
      const perk = keyframes(
        clamp01(ctx.elapsed / 0.6),
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.35, sx: 0.78, sy: 1.18 },
          { p: 1, sx: 0.86, sy: 1.04 },
        ],
        NEUTRAL,
      );
      return {
        ...perk,
        ox: lean.x,
        oy: lean.y - 0.04 * Math.abs(Math.sin(ctx.elapsed * 6)),
        jitter: 0.04,
        breathe: 0.5,
        liveliness: 0.7,
        brightness: 1,
      };
    }
    case 'celebrate':
      return ctx.variation < 0.5 ? celebrateFlip(p) : celebrateBounces(p);
    case 'play':
      return playPose(ctx);
    case 'warn':
      // Clear, restrained, no comedy: no jitter, swirl or bounce.
      return { ...NEUTRAL, sx: 0.9, sy: 0.9, brightness: 1, liveliness: 0.3, sign: seg(ctx.elapsed, 0.1, 0.6), signText: intent.caption ?? '!' };
    case 'listen': {
      // Open, receptive posture with a slow "ear" pulse; no fidgeting while listening.
      const t = ctx.elapsed;
      return {
        ...NEUTRAL,
        sx: 1.08 + 0.025 * Math.sin(t * 3),
        sy: 0.95 - 0.02 * Math.sin(t * 3),
        oy: -0.06,
        tilt: 0.07 * Math.sin(t * 0.8),
        liveliness: 0.6,
        breathe: 0.4,
        brightness: 1,
      };
    }
    case 'touch':
      return touchPose(ctx);
    case 'focus':
      // Quiet company: an hourglass of dots, dim and still. No fidgets.
      return { ...NEUTRAL, hourglass: seg(ctx.elapsed, 0.1, 1.2), brightness: 0.72, liveliness: 0.15, breathe: 0.25, breathPeriod: 6 };
    case 'game':
      return gamePose(ctx);
    case 'guest': {
      // Another character takes the front: the dots circle up (a quick swirl), then settle
      // into the guest's formation. Mote's own fidgets, breath and smile stay out of it.
      const t = ctx.elapsed;
      return { ...NEUTRAL, guest: seg(t, 0.15, 1.3), swirl: 1.1 * (1 - seg(t, 0.35, 1.3)), breathe: 0, liveliness: 0.05, brightness: 1 };
    }
    case 'tune': {
      // The note in big dots; Mote leans flat (left) or sharp (right) and glows when it's in tune.
      const tn = ctx.tuner;
      const t = ctx.elapsed;
      if (!tn) return { ...NEUTRAL, sx: 1.06, sy: 0.96, oy: -0.04, tilt: 0.05 * Math.sin(t * 0.9), breathe: 0.5, liveliness: 0.5, brightness: 0.85 };
      const lean = Math.max(-1, Math.min(1, tn.cents / 50));
      return { ...NEUTRAL, sign: 1, signText: `big:${tn.label}`, tilt: tn.inTune ? 0 : lean * 0.28, brightness: tn.inTune ? 1 : 0.85, liveliness: 0.3 };
    }
    case 'think': {
      // Controlled internal circulation with a thoughtful sway.
      const t = ctx.elapsed;
      return { ...NEUTRAL, sx: 0.9, sy: 0.92, swirl: 1.2, tilt: 0.1 * Math.sin(t * 1.3), oy: -0.04 * Math.abs(Math.sin(t * 2)), liveliness: 0.7, brightness: 0.95 };
    }
    case 'present':
      return presentPose(ctx);
    case 'search':
      return searchPose(ctx);
    case 'discover':
      return discoverPose(ctx);
    case 'uncertain': {
      // Honest hesitation: a slow head tilt and a question (or the given sign).
      const fig = figureKey(intent) ?? '#question';
      const amount = ctx.progress === null ? seg(ctx.elapsed, 0.2, 0.8) : envelope(p, 0.08, 0.22, 0.86, 0.97);
      return { ...NEUTRAL, tilt: 0.14 * Math.sin(ctx.elapsed * 1.1), sx: 0.96, liveliness: 0.6, sign: amount, signText: fig };
    }
  }
}

/** Delight A: crouch, launch, full backflip, splat landing, wobble. */
function celebrateFlip(p: number): Pose {
  const pose = keyframes(
    p,
    [
      { p: 0, sx: 1, sy: 1 },
      { p: 0.12, sx: 1.25, sy: 0.7, oy: 0.2 },
      { p: 0.24, sx: 0.82, sy: 1.3, oy: -0.9, brightness: 1 },
      { p: 0.42, sx: 0.9, sy: 1.1, oy: -1.25, tilt: -TAU * 0.6, swirl: 2 },
      { p: 0.52, sx: 1, sy: 1, oy: -0.6, tilt: -TAU },
      { p: 0.6, sx: 1.32, sy: 0.68, oy: 0.18, tilt: -TAU },
      { p: 0.7, sx: 0.9, sy: 1.12, oy: -0.15, tilt: -TAU },
      { p: 0.8, sx: 1.06, sy: 0.95, tilt: -TAU },
      { p: 1, sx: 1, sy: 1, oy: 0, tilt: -TAU, brightness: 0.88 },
    ],
    NEUTRAL,
  );
  return { ...pose, smile: envelope(p, 0.6, 0.68, 0.88, 0.97) };
}

/** Delight B: boing-boing-boing with a shimmy and a grin. */
function celebrateBounces(p: number): Pose {
  const pose = keyframes(
    p,
    [
      { p: 0, sx: 1, sy: 1 },
      { p: 0.08, sx: 1.2, sy: 0.76, oy: 0.16 },
      { p: 0.2, sx: 0.86, sy: 1.25, oy: -0.85, tilt: -0.15, brightness: 1 },
      { p: 0.32, sx: 1.24, sy: 0.74, oy: 0.12 },
      { p: 0.43, sx: 0.88, sy: 1.2, oy: -0.65, tilt: 0.15, swirl: 1.5 },
      { p: 0.54, sx: 1.22, sy: 0.78, oy: 0.1 },
      { p: 0.63, sx: 0.92, sy: 1.12, oy: -0.4, tilt: -0.1 },
      { p: 0.72, sx: 1.12, sy: 0.9, oy: 0.04, tilt: 0.08 },
      { p: 0.8, sx: 0.97, sy: 1.03, tilt: -0.05 },
      { p: 1, sx: 1, sy: 1, oy: 0, tilt: 0, brightness: 0.88 },
    ],
    NEUTRAL,
  );
  return { ...pose, smile: envelope(p, 0.6, 0.7, 0.9, 0.98) };
}

/** Being handled by the owner. Position (dragging, flight) comes from the body's physics; this is the attitude. */
function touchPose(ctx: PerformanceContext): Pose {
  const t = ctx.elapsed;
  const p = ctx.progress ?? 0;
  switch (ctx.intent.variant) {
    case 'pet':
      // Melts into the hand: a little flatter, warm, slow contented sway, a smile.
      return { ...NEUTRAL, sx: 1.1, sy: 0.9, oy: 0.06, tilt: 0.06 * Math.sin(t * 1.4), breathe: 1.4, breathPeriod: 5, liveliness: 0.45, brightness: 1, smile: seg(t, 0.4, 1.2) };
    case 'tickle':
      // Squirms and giggles.
      return { ...NEUTRAL, sx: 1 + 0.12 * Math.sin(t * 19), sy: 1 - 0.1 * Math.sin(t * 19), tilt: 0.22 * Math.sin(t * 11), jitter: 0.5, liveliness: 1.6, brightness: 1, smile: 1 };
    case 'tickled':
      // Catches its breath: a last wiggle or two, then settles with a grin.
      return { ...NEUTRAL, tilt: 0.18 * Math.sin(t * 12) * (1 - p), jitter: 0.3 * (1 - p), sx: 1 + 0.05 * (1 - p), smile: 1 - seg(p, 0.6, 1), brightness: 1 };
    case 'grasp':
      // Inside a hand: packed in and hidden, squirming; strays try to get out (the body does those).
      return { ...NEUTRAL, enclosed: 1, jitter: 0.2, liveliness: 1.3, brightness: 1 };
    case 'perch': {
      // Lands on an open palm: squashes on contact, springs, then sits a little flat, looking about.
      const land = keyframes(
        Math.min(1, t / 0.75),
        [
          { p: 0, sx: 0.94, sy: 1.08 },
          { p: 0.16, sx: 1.28, sy: 0.72, oy: 0.24, brightness: 1 },
          { p: 0.42, sx: 0.93, sy: 1.1, oy: -0.08 },
          { p: 0.7, sx: 1.12, sy: 0.89, oy: 0.1 },
          { p: 1, sx: 1.07, sy: 0.94, oy: 0.06, brightness: 0.95 },
        ],
        NEUTRAL,
      );
      return { ...land, tilt: 0.05 * seg(t, 0.75, 2) * Math.sin(t * 0.9), liveliness: 0.7, breathe: 1.2, smile: 0.8 * seg(t, 0.8, 1.3) * (1 - seg(t, 2.8, 3.4)) };
    }
    case 'slipped': {
      // The hand tipped: a slide, arms-out wobble in the air, then composed again.
      const way = ctx.variation < 0.5 ? 1 : -1;
      return keyframes(
        p,
        [
          { p: 0, sx: 1.07, sy: 0.94, oy: 0.06 },
          { p: 0.15, sx: 0.88, sy: 1.18, tilt: 0.35 * way, jitter: 0.25, brightness: 1 },
          { p: 0.35, sx: 1.12, sy: 0.9, tilt: -0.3 * way, jitter: 0.15 },
          { p: 0.52, sx: 0.98, sy: 1.03, tilt: 0.2 * way, jitter: 0 },
          { p: 0.7, tilt: -0.1 * way, sx: 1, sy: 1 },
          { p: 1, tilt: 0, sx: 1, sy: 1, oy: 0, brightness: 0.88 },
        ],
        NEUTRAL,
      );
    }
    case 'escaped': {
      // Bursts out of the hand (the body gives the dots their outward kick), overshoots,
      // regroups, shakes itself off, and looks pleased with itself.
      const spin = ctx.variation < 0.5 ? 1 : -1;
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1.5, sy: 1.5, jitter: 0.5, brightness: 1 },
          { p: 0.16, sx: 0.9, sy: 0.92, jitter: 0.2 },
          { p: 0.3, sx: 1.07, sy: 1.04, jitter: 0 },
          { p: 0.42, sx: 1, sy: 1, tilt: 0 },
          { p: 0.52, tilt: 0.26 * spin },
          { p: 0.6, tilt: -0.24 * spin },
          { p: 0.68, tilt: 0.16 * spin },
          { p: 0.76, tilt: -0.08 * spin },
          { p: 0.84, tilt: 0 },
          { p: 1, sx: 1, sy: 1, tilt: 0, brightness: 0.88 },
        ],
        NEUTRAL,
      );
      return { ...pose, smile: 0.8 * envelope(p, 0.82, 0.88, 0.96, 1) };
    }
    case 'hold':
      // Dangles: stretched, kicking a little.
      return { ...NEUTRAL, sx: 0.84, sy: 1.22, jitter: 0.12, liveliness: 1.3, tilt: 0.08 * Math.sin(t * 5), brightness: 1 };
    case 'squish':
      return { ...NEUTRAL, sx: 1 + 0.45 * seg(t, 0, 0.45), sy: 1 - 0.4 * seg(t, 0, 0.45), oy: 0.3 * seg(t, 0, 0.45), liveliness: 0.4, brightness: 1 };
    case 'unsquish':
      return keyframes(
        p,
        [
          { p: 0, sx: 1.45, sy: 0.6, oy: 0.3 },
          { p: 0.3, sx: 0.78, sy: 1.32, oy: -0.35, brightness: 1 },
          { p: 0.6, sx: 1.1, sy: 0.9, oy: 0.05 },
          { p: 1, sx: 1, sy: 1, oy: 0, brightness: 0.88 },
        ],
        NEUTRAL,
      );
    case 'flung': {
      // Tumbles through the air, splats, wobbles dizzily, then grins.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 0.9, sy: 1.15, brightness: 1 },
          { p: 0.4, tilt: TAU * (ctx.variation < 0.5 ? 1 : -1), sx: 0.95, sy: 1.05 },
          { p: 0.55, sx: 1.35, sy: 0.65, tilt: TAU * (ctx.variation < 0.5 ? 1 : -1) },
          { p: 0.7, sx: 0.95, sy: 1.08, jitter: 0.3, tilt: TAU * (ctx.variation < 0.5 ? 1 : -1) + 0.15 },
          { p: 0.85, sx: 1.04, sy: 0.97, jitter: 0.1, tilt: TAU * (ctx.variation < 0.5 ? 1 : -1) - 0.1 },
          { p: 1, sx: 1, sy: 1, tilt: TAU * (ctx.variation < 0.5 ? 1 : -1), brightness: 0.88 },
        ],
        NEUTRAL,
      );
      return { ...pose, swirl: 2.5 * envelope(p, 0.6, 0.65, 0.8, 0.9), smile: envelope(p, 0.82, 0.88, 0.96, 1) };
    }
    default:
      return NEUTRAL;
  }
}

/** Playing catch. Running and jumping come from the body's travel target; this is the attitude. */
function gamePose(ctx: PerformanceContext): Pose {
  const t = ctx.elapsed;
  const p = ctx.progress ?? 0;
  const lean = ctx.focus ? towards(ctx.focus, 0.25).x : 0;
  switch (ctx.intent.variant) {
    case 'caught':
      return { ...celebrateBounces(p), tilt: 0 };
    case 'missed':
      // Droops, then shakes it off.
      return { ...NEUTRAL, sx: 1.15 - 0.15 * seg(p, 0.6, 1), sy: 0.85 + 0.15 * seg(p, 0.6, 1), tilt: -0.12 * (1 - seg(p, 0.6, 1)), jitter: 0.25 * envelope(p, 0.65, 0.72, 0.85, 0.95), liveliness: 0.6, brightness: 0.8 };
    case 'toss':
      return keyframes(p, [{ p: 0, sx: 1, sy: 1 }, { p: 0.35, sx: 1.18, sy: 0.82, oy: 0.12 }, { p: 0.6, sx: 0.85, sy: 1.2, oy: -0.25, brightness: 1 }, { p: 1, sx: 1, sy: 1 }], NEUTRAL);
    case 'owner-caught':
      return { ...NEUTRAL, sy: 1 + 0.15 * envelope(p, 0, 0.3, 0.5, 1), oy: -0.3 * envelope(p, 0, 0.3, 0.5, 1), brightness: 1, smile: envelope(p, 0.1, 0.3, 0.7, 1) };
    case 'owner-missed':
      return { ...NEUTRAL, tilt: 0.2 * Math.sin(t * 3) * (1 - p), sx: 1.05, sy: 0.95, brightness: 0.85 };
    default:
      // Ready: on its toes, eyes on the ball (leans toward it).
      return { ...NEUTRAL, sx: 0.95, sy: 1.06, oy: -0.06 * Math.abs(Math.sin(t * 4)), tilt: lean * 0.6, liveliness: 1.1, brightness: 0.95 };
  }
}

/**
 * Searching its own knowledge (director direction, 2026-12-12: Mote as a universe of
 * information): the body settles and finders, a handful of bright dots, hop from spot to spot
 * through it, each spot lighting as it is checked, while a faint wave of light runs out from
 * the centre. Outside the notes (research), feelers reach out of the body instead and sweep
 * around, feeling for something.
 */
function searchPose(ctx: PerformanceContext): Pose {
  const t = ctx.elapsed;
  const wave = seg(t, 0.05, 0.4);
  if (ctx.intent.variant === 'external') {
    return { ...NEUTRAL, wave: 0.3 * wave, reach: seg(t, 0.15, 0.9), sx: 0.97, sy: 0.97, oy: -0.04 * seg(t, 0, 0.6), liveliness: 0.45, brightness: 0.86 };
  }
  return { ...NEUTRAL, wave: 0.35 * wave, finders: seg(t, 0.1, 0.6), dim: 0.6 * seg(t, 0.1, 0.6), sx: 1 - 0.05 * wave, sy: 1 - 0.05 * wave, liveliness: 0.35, brightness: 0.88, breathe: 0.6 };
}

/**
 * Retrieval result. Found: the dot that holds the answer (an actual result id, the same dot
 * every time) flares; the finders rush over and circle it (the discovery dance); then it is
 * drawn into the centre, where the answer is presented, and they go home. The other matches light up joined
 * into a constellation by bright links, while the rest dim. No camera move: contrast, not size.
 * From outside (research), the feeler that reached out comes back carrying it, and the other
 * feelers gather round it the same way.
 * None: the finders drift home with nothing lit, then a small shrug. No fake highlight.
 */
function discoverPose(ctx: PerformanceContext): Pose {
  if (ctx.intent.variant === 'none') {
    const p = ctx.progress ?? Math.min(1, ctx.elapsed / 2.6);
    const shrug = envelope(p, 0.35, 0.5, 0.7, 0.9);
    return {
      ...NEUTRAL,
      wave: 0.35 * (1 - seg(p, 0.05, 0.35)),
      finders: 1 - seg(p, 0.05, 0.4),
      sx: 1 + 0.15 * shrug,
      sy: 1 - 0.18 * shrug,
      oy: 0.08 * shrug,
      tilt: 0.12 * shrug,
      brightness: 0.75,
    };
  }
  // Found: open-ended; holds while the result is read. Stop and flare, gather round, draw it in.
  const t = ctx.elapsed;
  const outside = ctx.intent.referenceId?.startsWith('src-') ?? false;
  return {
    ...NEUTRAL,
    wave: 0.35 * (1 - seg(t, 0.1, 0.5)),
    reach: outside ? 1 - seg(t, 0.9, 1.9) : 0, // the feeler comes home slowly, carrying it
    finders: outside ? 0 : 1 - seg(t, 1.6, 2.3),
    gather: seg(t, 0.1, 0.6) * (1 - seg(t, 1.6, 2.3)),
    highlight: seg(t, 0.05, 0.35),
    highlightPull: seg(t, 0.9, 1.8),
    dim: 0.75 * seg(t, 0.4, 0.9),
    liveliness: 0.45,
    brightness: 0.95,
  };
}

/** The figure to form for an intent: its sign text, else "#<symbol>" (smile is handled as a body formation). */
function figureKey(intent: ExpressionIntent): string | null {
  if (intent.caption) return isGlance(intent) ? `big:${intent.caption}` : intent.caption;
  if (intent.symbol && !isFaceSymbol(intent.symbol)) return `#${intent.symbol}`;
  return null;
}

/**
 * A short fact at a glance ("3:42", "22°C", "40%", or YES / NO for a yes-or-no question): drawn
 * at double size, so it reads from across a room. Other signs keep their approved size.
 */
export function isGlance(intent: ExpressionIntent): boolean {
  const c = intent.caption ?? '';
  return intent.kind === 'present' && c.length <= 5 && (/\d/.test(c) || (!!intent.verdict && (c === 'YES' || c === 'NO')));
}

/** Show a short response: little anticipation, pop the sign/symbol, hold with a happy bob, dissolve. */
function presentPose(ctx: PerformanceContext): Pose {
  const v = ctx.intent.variant;
  if (v === 'drumroll' || v === 'oracle' || v === 'joke') return flourishPose(ctx, v);
  const p = ctx.progress ?? Math.min(1, ctx.elapsed / 3);
  const greeting = ctx.intent.variant === 'greeting';
  const pose = keyframes(
    p,
    [
      { p: 0, sx: 1, sy: 1 },
      { p: 0.06, sx: 1.14, sy: 0.8, oy: 0.08, brightness: 1 },
      { p: 0.14, sx: 0.94, sy: 1.08, oy: greeting ? -0.45 : -0.15 },
      { p: 0.22, sx: 1, sy: 1, oy: 0 },
      { p: 1, sx: 1, sy: 1, brightness: 0.9 },
    ],
    NEUTRAL,
  );
  const fig = figureKey(ctx.intent);
  const sym = ctx.intent.symbol;
  const said = verdictGesture({ ...pose }, ctx);
  if (isFaceSymbol(sym)) {
    const amt = envelope(p, 0.1, 0.2, 0.85, 0.97);
    return facePosture({ ...said, smile: amt, face: sym }, sym, ctx.elapsed, amt);
  }
  if (fig && ctx.intent.detail) {
    // Two signs: put the first down, hold up the second.
    return p < 0.5 ? { ...said, sign: envelope(p, 0.06, 0.14, 0.42, 0.5), signText: fig } : { ...said, sign: envelope(p, 0.5, 0.58, 0.88, 0.97), signText: ctx.intent.detail };
  }
  return { ...said, sign: fig ? envelope(p, 0.08, 0.2, 0.86, 0.97) : 0, signText: fig ?? '' };
}

/** When a yes, no or not sure is shown: the first second and a half of the answer. */
export const VERDICT_GESTURE_S = { from: 0.15, to: 1.55 };

/**
 * Yes, no or not sure, readable from the silhouette (with the sound or without): two nods
 * (dips), two shakes (side to side with a little lean), or a slow head tilt. Small, like a
 * nod across a room, and over in a second and a half.
 */
export function verdictGesture(pose: Pose, ctx: PerformanceContext): Pose {
  const v = ctx.intent.verdict;
  if (!v) return pose;
  const t = ctx.elapsed - VERDICT_GESTURE_S.from;
  const k = seg(t, 0, 0.15) * (1 - seg(t, 1.2, 1.4));
  if (k <= 0) return pose;
  if (v === 'yes') return { ...pose, oy: pose.oy + 0.13 * k * (1 - Math.cos(t * TAU * 1.6)) * 0.5, sy: pose.sy - 0.04 * k * (1 - Math.cos(t * TAU * 1.6)) * 0.5 };
  if (v === 'no') return { ...pose, ox: pose.ox + 0.13 * k * Math.sin(t * TAU * 1.8), tilt: pose.tilt + 0.05 * k * Math.sin(t * TAU * 1.8) };
  return { ...pose, tilt: pose.tilt + 0.16 * k, ox: pose.ox + 0.03 * k };
}

/**
 * Body language that goes with each face, scaled by how fully the face is
 * formed. Readable from the silhouette alone, so the face isn't the only cue.
 */
function facePosture(pose: Pose, face: FaceSymbol, t: number, k: number): Pose {
  switch (face) {
    case 'smile':
      return pose;
    case 'sad': // slumps, dims, breathes slowly
      return { ...pose, sy: pose.sy - 0.08 * k, sx: pose.sx - 0.03 * k, oy: pose.oy + 0.1 * k, brightness: pose.brightness - 0.18 * k, liveliness: pose.liveliness - 0.5 * k, breathPeriod: 6 };
    case 'angry': // puffs up, shakes, little puffs of steam rise
      return { ...pose, sx: pose.sx + 0.06 * k, sy: pose.sy + 0.04 * k, tilt: 0.05 * k * Math.sin(t * 22), jitter: 0.35 * k, puff: k, brightness: pose.brightness + 0.1 * k };
    case 'embarrassed': // shrinks and turns a little away
      return { ...pose, sx: pose.sx - 0.08 * k, sy: pose.sy - 0.08 * k, tilt: -0.16 * k + 0.03 * k * Math.sin(t * 3), ox: pose.ox - 0.12 * k, oy: pose.oy + 0.06 * k, liveliness: pose.liveliness - 0.3 * k };
    case 'goofy': // wobbles side to side
      return { ...pose, tilt: 0.2 * k * Math.sin(t * 5), sx: pose.sx + 0.06 * k * Math.sin(t * 10), sy: pose.sy - 0.06 * k * Math.sin(t * 10), liveliness: pose.liveliness + 0.4 * k };
    case 'cringe': // recoils: squeezes narrow, leans back, shudders
      return { ...pose, sx: pose.sx - 0.14 * k, sy: pose.sy + 0.06 * k, ox: pose.ox - 0.18 * k, tilt: -0.1 * k, jitter: 0.25 * k };
  }
}

/**
 * Ritual reveals. The build-up takes the first ~1.8 s (the runtime adds that
 * time), then the figure appears; the readable text carries the content.
 */
function flourishPose(ctx: PerformanceContext, v: 'drumroll' | 'oracle' | 'joke'): Pose {
  const total = (ctx.intent.durationMs ?? 5000) / 1000;
  const p = ctx.progress ?? Math.min(1, ctx.elapsed / total);
  const lead = Math.min(0.6, 1.8 / total);
  const fig = figureKey(ctx.intent);
  const t = ctx.elapsed;
  const reveal = envelope(p, lead, lead + 0.06, 0.88, 0.98);
  const pop = envelope(p, lead - 0.02, lead + 0.02, lead + 0.04, lead + 0.1);
  if (v === 'drumroll') {
    // Tense little shimmy that builds, then TA-DA.
    const roll = envelope(p, 0, lead * 0.2, lead * 0.9, lead);
    return {
      ...NEUTRAL,
      tilt: 0.07 * Math.sin(t * 38) * roll,
      sx: 1 - 0.12 * roll + 0.1 * pop,
      sy: 1 - 0.12 * roll - 0.1 * pop,
      oy: 0.06 * roll - 0.3 * pop,
      jitter: 1.2 * roll,
      brightness: 0.75 + 0.25 * Math.max(seg(p, 0, lead), pop),
      sign: fig ? reveal : 0,
      signText: fig ?? '',
    };
  }
  if (v === 'oracle') {
    // Gathers into a slowly glowing orb, swirls, then the answer surfaces.
    const orb = envelope(p, 0, lead * 0.4, lead * 0.95, lead + 0.04);
    const glow = 0.5 + 0.5 * Math.sin(t * 3.2);
    return {
      ...NEUTRAL,
      sx: 1 - 0.32 * orb,
      sy: 1 - 0.32 * orb,
      oy: -0.18 * orb,
      swirl: 3 * orb,
      liveliness: 1 - 0.5 * orb,
      brightness: 0.75 + 0.25 * (orb * glow + pop),
      sign: fig ? reveal : 0,
      signText: fig ?? '',
    };
  }
  // Joke: show the sign right away; a "ba-dum-tss" double hop at the end.
  let hop = 0;
  for (const at of [0.8, 0.86]) hop = Math.max(hop, envelope(p, at, at + 0.02, at + 0.03, at + 0.06));
  return {
    ...NEUTRAL,
    oy: -0.25 * hop,
    sy: 1 + 0.1 * hop,
    jitter: envelope(p, 0.9, 0.91, 0.93, 0.97) * 1.5,
    sign: fig ? envelope(p, 0.06, 0.16, 0.78, 0.86) : 0,
    signText: fig ?? '',
    smile: envelope(p, 0.88, 0.92, 0.97, 1),
  };
}

/**
 * Musical awakening, then dancing: a subtle pulse first, building into full
 * movement as the music persists. Bass → expansion, mids → deformation,
 * highs → fine shimmer, onsets → hops and alternating sways, sustain → flow.
 */
function musicPose(ctx: PerformanceContext): Pose {
  const a = ctx.audio;
  const t = ctx.elapsed;
  const dance = seg(t, 0.5, 5);
  if (!a) return { ...NEUTRAL, sx: 1 + 0.03 * Math.sin(t * 6), sy: 1 - 0.03 * Math.sin(t * 6) };
  const style = ctx.intent.variant;
  const side = ctx.beats % 2 === 0 ? 1 : -1;
  // Blend in a new style over ~1 s so a mood change reads as a shift, not a cut.
  const m = seg(t, 0, 1.2);
  if (style === 'heavy') {
    // Headbang: snap forward on each hit, whip back, chunky and dense.
    const hit = a.onset;
    return {
      ...NEUTRAL,
      tilt: (0.9 * hit - 0.2) * m * dance + side * 0.05,
      oy: 0.12 * hit * m,
      sx: 1 + 0.18 * hit + 0.08 * a.bass,
      sy: 1 - 0.22 * hit + 0.05 * a.bass,
      jitter: (0.5 + 0.8 * a.level) * m,
      swirl: 0.3 * a.level,
      // The body itself goes ragged: spikes punch out on each hit and re-form somewhere new.
      spikes: m * dance * (0.35 + 0.65 * Math.max(hit, 0.6 * a.bass)),
      liveliness: 1.8,
      breathe: 0.2,
      brightness: 0.85 + 0.15 * Math.max(a.level, hit),
    };
  }
  if (style === 'chill') {
    // Slow sway and float: eyes-closed-at-a-show energy. The outer dots drift off into a
    // slow tilted ring, a little planet adrift in space.
    const sway = Math.sin(t * 1.1);
    return {
      ...NEUTRAL,
      orbit: m * seg(t, 0.8, 4) * (0.85 + 0.15 * a.level),
      tilt: 0.16 * sway * m,
      ox: 0.18 * sway * m,
      oy: -0.08 * (0.5 + 0.5 * Math.sin(t * 0.55)) * m,
      // The core draws in a little as its ring leaves, so planet and ring read apart.
      sx: 1 + 0.05 * a.level - 0.14 * m,
      sy: 1 + 0.05 * a.level - 0.14 * m,
      swirl: 0.5 * m,
      liveliness: 0.6,
      breathe: 1.2,
      breathPeriod: 5,
      brightness: 0.8 + 0.1 * a.level,
    };
  }
  if (style === 'upbeat') {
    // Bounce on every beat, side step on alternate beats, grinning the whole time
    // (the grin widens on each hop).
    const hop = a.onset * m;
    return {
      ...NEUTRAL,
      smile: m * dance * (0.7 + 0.3 * hop),
      face: 'smile',
      oy: -0.45 * hop,
      ox: side * 0.2 * dance * m,
      sx: 1 + 0.15 * (1 - hop) * a.bass - 0.06 * hop,
      sy: 1 - 0.15 * (1 - hop) * a.bass + 0.1 * hop,
      tilt: side * 0.14 * dance,
      swirl: 0.8 * a.level,
      liveliness: 1.6,
      breathe: 0.3,
      brightness: 0.85 + 0.15 * Math.max(a.level, hop),
    };
  }
  if (style === 'bright') {
    // Twinkle: lifted, light, little shimmering hops, brightness riding the treble.
    return {
      ...NEUTRAL,
      oy: -0.12 * m - 0.12 * a.onset,
      sx: 0.95 + 0.06 * Math.sin(t * 4),
      sy: 1.05 - 0.06 * Math.sin(t * 4),
      tilt: 0.08 * Math.sin(t * 2.2),
      jitter: 0.6 * a.high * m,
      swirl: 1.4 * m,
      liveliness: 1.3,
      brightness: 0.85 + 0.15 * a.high,
    };
  }
  const pulse = 1 + 0.1 * a.bass + 0.14 * a.bass * dance;
  const wobble = 0.16 * a.mid * dance * Math.sin(t * 2.4);
  const hop = a.onset * (0.15 + 0.4 * dance);
  return {
    ...NEUTRAL,
    sx: pulse * (1 + wobble) + 0.1 * a.onset * dance,
    sy: pulse * (1 - wobble) - 0.12 * a.onset * dance + 0.06 * hop,
    oy: -0.55 * hop,
    ox: side * 0.12 * dance * a.level,
    tilt: side * (0.08 + 0.18 * dance) * (0.3 + 0.7 * a.level),
    jitter: 0.3 * a.high * dance,
    swirl: 1.2 * a.level * (1 - a.onset) * dance,
    liveliness: 1 + 1.2 * a.high,
    breathe: 0.3,
    brightness: 0.82 + 0.18 * Math.max(a.level, a.onset),
  };
}

function towards(v: { x: number; y: number }, max: number) {
  const d = Math.hypot(v.x, v.y) || 1;
  const m = Math.min(max, d * 0.15);
  return { x: (v.x / d) * m, y: (v.y / d) * m };
}

function noticePose(ctx: PerformanceContext): Pose {
  const f = ctx.focus;
  if (!f) return { ...NEUTRAL, tilt: 0.1 };
  const t = ctx.elapsed;
  const lean = towards(f, 0.38);
  // Lean the top toward the focus: lean right → clockwise tilt.
  const tilt = Math.max(-0.36, Math.min(0.36, f.x * 0.09));
  // Double take: a quick overshooting snap toward the thing, then settle in.
  const take = t < 0.5 ? Math.sin((t / 0.5) * Math.PI) * 0.6 : 0;
  // Cautious approach: ramp in, then hesitate back and forth; excited little bounces.
  const ramp = seg(t, 0.3, 1.1);
  const hesitate = 0.7 + 0.3 * Math.sin(t * 2.6);
  const bounce = Math.abs(Math.sin(t * 5)) * 0.06 * ramp;
  return {
    ...NEUTRAL,
    ox: lean.x * (1 + take),
    oy: lean.y - bounce,
    sx: 1.04 - bounce * 0.4,
    sy: 1.02 + bounce * 0.6,
    tilt: tilt * (1 + take),
    liveliness: 1.4,
    brightness: 0.95,
    scout: ramp * hesitate,
  };
}

function playPose(ctx: PerformanceContext): Pose {
  const p = ctx.progress ?? 0;
  const v = ctx.intent.variant;
  if (v === 'stray-particle') {
    // A dot wanders off; Mote notices (lean, double take), retrieves it, then a satisfied hop.
    const stray = envelope(p, 0.02, 0.5, 0.62, 0.9);
    const notice = envelope(p, 0.38, 0.46, 0.8, 0.9);
    const d = ctx.strayDir;
    const hop = envelope(p, 0.88, 0.93, 0.95, 1);
    return {
      ...NEUTRAL,
      stray,
      tilt: d.x * 0.25 * notice,
      ox: d.x * 0.18 * notice,
      oy: d.y * 0.12 * notice - 0.3 * hop,
      sx: 1 + 0.06 * notice,
      sy: 1 + 0.1 * hop,
    };
  }
  if (v === 'zoomies') {
    // Wind up, tear around a lap (stretched along the direction of travel), skid, dizzy wobble.
    const run = seg(p, 0.12, 0.78);
    const a = run * TAU;
    const amp = envelope(p, 0.1, 0.25, 0.7, 0.85);
    const dx = Math.cos(a); // direction of travel along the lap
    const windup = envelope(p, 0, 0.08, 0.1, 0.16);
    const dizzy = envelope(p, 0.8, 0.86, 0.94, 1);
    return {
      ...NEUTRAL,
      ox: Math.sin(a) * 2.2 * amp,
      oy: (1 - Math.cos(a)) * -0.35 * amp + 0.1 * windup,
      sx: 1 + 0.28 * amp * Math.abs(dx) + 0.15 * windup,
      sy: 1 - 0.18 * amp * Math.abs(dx) - 0.15 * windup,
      tilt: 0.35 * amp * dx + 0.18 * dizzy * Math.sin(p * 60),
      swirl: 1.5 * amp,
      liveliness: 1.6,
      brightness: 1,
    };
  }
  const rare = rarePose(ctx, v ?? '');
  if (rare) return rare;
  const text = ctx.intent.caption ?? '?';
  if (v === 'collapse-sign') {
    const pose = keyframes(
      p,
      [
        { p: 0, sx: 1, sy: 1 },
        { p: 0.1, sx: 1.5, sy: 0.28, oy: 0.68, brightness: 0.6 },
        { p: 0.3, sx: 1.5, sy: 0.28, oy: 0.68, brightness: 0.6 },
        { p: 0.36, sx: 0.9, sy: 1.2, oy: -0.2, brightness: 0.95 },
        { p: 0.42, sx: 1, sy: 1, oy: 0 },
        { p: 1, sx: 1, sy: 1 },
      ],
      NEUTRAL,
    );
    return { ...pose, sign: envelope(p, 0.42, 0.55, 0.85, 0.97), signText: text };
  }
  // Default sign gag: anticipation squash, pop the sign up, hold, dissolve.
  const pose = keyframes(
    p,
    [
      { p: 0, sx: 1, sy: 1 },
      { p: 0.1, sx: 1.15, sy: 0.75, oy: 0.1, brightness: 1 },
      { p: 0.2, sx: 1, sy: 1 },
      { p: 1, sx: 1, sy: 1, brightness: 0.88 },
    ],
    NEUTRAL,
  );
  return { ...pose, sign: envelope(p, 0.1, 0.24, 0.82, 0.96), signText: text };
}

/**
 * Rare and seasonal behaviours (original). Each is a short scene with a
 * beginning, a twist and a recovery, so it reads as a little joke.
 */
function rarePose(ctx: PerformanceContext, v: string): Pose | null {
  const p = ctx.progress ?? 0;
  switch (v) {
    case 'sneeze': {
      // "Ah… ah…" (two inhales, leaning back), CHOO (scatter), regroup, sheepish shrink.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.14, sx: 0.95, sy: 1.12, oy: -0.08, tilt: -0.12, brightness: 0.95 },
          { p: 0.22, sx: 1, sy: 1.02, oy: 0, tilt: -0.04 },
          { p: 0.38, sx: 0.9, sy: 1.22, oy: -0.15, tilt: -0.2, brightness: 1 },
          { p: 0.44, sx: 0.9, sy: 1.24, oy: -0.16, tilt: -0.22 },
          { p: 0.47, sx: 2.3, sy: 1.9, oy: 0.1, tilt: 0.25, jitter: 2.5, brightness: 1 },
          { p: 0.58, sx: 1.7, sy: 1.5, oy: 0.05, tilt: 0.1, jitter: 0.8 },
          { p: 0.72, sx: 1, sy: 1, oy: 0, tilt: 0 },
          { p: 0.82, sx: 0.88, sy: 0.88, oy: 0.06, brightness: 0.7 },
          { p: 0.92, sx: 0.9, sy: 0.9, tilt: 0.08, brightness: 0.72 },
          { p: 1, sx: 1, sy: 1, brightness: 0.85 },
        ],
        NEUTRAL,
      );
      return { ...pose, liveliness: 1.4 };
    }
    case 'escape': {
      // A dot makes a break for it. Mote does a double take, chases it down (the
      // trail streams behind), catches it, and waddles home pleased.
      const d = ctx.strayDir;
      const run = seg(p, 0.3, 0.62);
      const home = seg(p, 0.72, 0.95);
      const chase = run * (1 - home);
      const take = envelope(p, 0.18, 0.22, 0.26, 0.3);
      return {
        ...NEUTRAL,
        stray: envelope(p, 0.02, 0.2, 0.5, 0.66),
        ox: d.x * 1.7 * chase + d.x * 0.1 * take,
        oy: d.y * 0.6 * chase - 0.2 * envelope(p, 0.64, 0.68, 0.7, 0.74),
        tilt: d.x * (0.35 * envelope(p, 0.3, 0.35, 0.55, 0.62) - 0.15 * envelope(p, 0.72, 0.78, 0.9, 0.95)),
        sx: 1 + 0.2 * envelope(p, 0.3, 0.35, 0.55, 0.62),
        sy: 1 - 0.12 * envelope(p, 0.3, 0.35, 0.55, 0.62) + 0.1 * envelope(p, 0.64, 0.68, 0.7, 0.74),
        liveliness: 1.4,
        brightness: 0.95,
      };
    }
    case 'ball': {
      // Alone with its ball (the ball and the running come from the host): a look, a wind-up, and pleased after.
      const windup = envelope(p, 0.04, 0.1, 0.12, 0.16);
      const pleased = envelope(p, 0.84, 0.88, 0.92, 0.98);
      return { ...NEUTRAL, sx: 1 + 0.08 * windup, sy: 1 - 0.12 * windup + 0.1 * pleased, oy: 0.08 * windup - 0.22 * pleased, tilt: -0.16 * windup + 0.1 * Math.sin(ctx.elapsed * 14) * pleased, brightness: 0.95 };
    }
    case 'juggle': {
      // Three top dots go up and around; Mote bobs in rhythm, then takes a small bow.
      const juggle = envelope(p, 0.05, 0.15, 0.82, 0.9);
      const bow = envelope(p, 0.88, 0.92, 0.96, 1);
      const bob = Math.abs(Math.sin(ctx.elapsed * Math.PI * 2.2)) * juggle;
      return {
        ...NEUTRAL,
        juggle,
        oy: -0.05 * bob + 0.1 * bow,
        sx: 1 + 0.04 * (1 - bob) * juggle,
        sy: 1 - 0.04 * (1 - bob) * juggle - 0.12 * bow,
        tilt: 0.05 * Math.sin(ctx.elapsed * 3) * juggle + 0.3 * bow,
        brightness: 0.95,
      };
    }
    case 'doze': {
      // Nods off standing up (droops, dims, a snore bubble), jolts awake, looks around: nobody saw.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.25, sx: 1.06, sy: 0.88, oy: 0.08, tilt: 0.1, brightness: 0.6 },
          { p: 0.4, sx: 1.08, sy: 0.84, oy: 0.12, tilt: 0.18, brightness: 0.5 },
          { p: 0.56, sx: 1.12, sy: 0.8, oy: 0.15, tilt: 0.22, brightness: 0.45 },
          { p: 0.6, sx: 0.88, sy: 1.25, oy: -0.35, tilt: -0.05, jitter: 2, brightness: 1 },
          { p: 0.68, sx: 1, sy: 1, oy: 0, tilt: 0, jitter: 0.3 },
          { p: 0.76, tilt: -0.28, ox: -0.12 },
          { p: 0.86, tilt: 0.28, ox: 0.12 },
          { p: 1, sx: 1, sy: 1, tilt: 0, ox: 0, brightness: 0.88 },
        ],
        NEUTRAL,
      );
      return { ...pose, puff: envelope(p, 0.3, 0.4, 0.55, 0.6), breathe: 1 - 0.6 * envelope(p, 0.1, 0.25, 0.55, 0.6), breathPeriod: 4 + 2 * seg(p, 0.1, 0.4) };
    }
    case 'hiccups': {
      // Four little involuntary hops, each a surprise.
      let pop = 0;
      for (const at of [0.12, 0.36, 0.55, 0.8]) pop = Math.max(pop, envelope(p, at, at + 0.02, at + 0.04, at + 0.1));
      return {
        ...NEUTRAL,
        oy: -0.28 * pop,
        sy: 1 + 0.14 * pop,
        sx: 1 - 0.06 * pop,
        jitter: 1.4 * pop,
        tilt: 0.06 * Math.sin(p * 40) * pop,
        brightness: 0.88 + 0.1 * pop,
      };
    }
    // ── Proposed gags (COMPANIONSHIP.md item 17; BEHAVIORS → Proposed). Each runs
    // setup → anticipation → action → reaction → settle (item 19).
    case 'failed-jump': {
      // Eyes something up high, crouches, leaps, hangs straining at the top, drops and
      // splats, regroups a little embarrassed, and gives the spot one last look.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.1, sx: 0.96, sy: 1.08, oy: -0.05, tilt: -0.12 },
          { p: 0.16, sx: 0.96, sy: 1.08, oy: -0.05, tilt: -0.12 },
          { p: 0.3, sx: 1.32, sy: 0.6, oy: 0.26, tilt: 0 },
          { p: 0.4, sx: 0.68, sy: 1.55, oy: -1.15, brightness: 1 },
          { p: 0.48, sx: 0.62, sy: 1.65, oy: -1.2, brightness: 1 },
          { p: 0.56, sx: 0.8, sy: 1.3, oy: 0.1 },
          { p: 0.6, sx: 1.7, sy: 0.4, oy: 0.46, jitter: 1.6, brightness: 0.75 },
          { p: 0.7, sx: 1, sy: 1, oy: 0.05, jitter: 0.2, brightness: 0.72 },
          { p: 0.74, tilt: 0.14 },
          { p: 0.78, tilt: -0.14 },
          { p: 0.82, tilt: 0 },
          { p: 0.9, sx: 0.98, sy: 1.04, oy: -0.04, tilt: -0.12, brightness: 0.85 },
          { p: 1, sx: 1, sy: 1, oy: 0, tilt: 0 },
        ],
        NEUTRAL,
      );
      const hang = envelope(p, 0.4, 0.42, 0.48, 0.52);
      return { ...pose, jitter: pose.jitter + 0.5 * hang, smile: 0.9 * envelope(p, 0.64, 0.7, 0.8, 0.86), face: 'embarrassed', liveliness: 1.2 };
    }
    case 'hide-peek': {
      // A glance each way, a duck, gone (sinks out of sight and goes dark). Peeks back up,
      // looks left and right, ducks again, then pops up with a grin.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.05, tilt: -0.22, ox: -0.1 },
          { p: 0.1, tilt: 0.22, ox: 0.1 },
          { p: 0.16, tilt: 0, ox: 0, sx: 1.15, sy: 0.84, oy: 0.1 },
          { p: 0.28, sx: 0.8, sy: 0.3, oy: 1.6, brightness: 0.08 },
          { p: 0.44, sx: 0.8, sy: 0.3, oy: 1.6, brightness: 0.08 },
          { p: 0.52, sx: 0.9, sy: 0.55, oy: 0.9, brightness: 0.7 },
          { p: 0.6, sx: 0.9, sy: 0.55, oy: 0.9, tilt: -0.25, brightness: 0.7 },
          { p: 0.7, sx: 0.9, sy: 0.55, oy: 0.9, tilt: 0.25, brightness: 0.7 },
          { p: 0.76, sx: 0.85, sy: 0.4, oy: 1.3, tilt: 0, brightness: 0.3 },
          { p: 0.84, sx: 0.88, sy: 1.22, oy: -0.22, brightness: 1 },
          { p: 0.9, sx: 1, sy: 1, oy: 0 },
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
      return { ...pose, smile: envelope(p, 0.84, 0.88, 0.95, 0.99), face: 'goofy' };
    }
    case 'daydream': {
      // Slows right down, gaze drifting; a shape slowly forms out of its dots (a cloud, a heart,
      // a note…), hangs there, and dissolves. A small jolt: back to the here and now.
      const dreams = ['cloud', 'heart', 'star', 'note', 'sun', 'lightbulb'] as const;
      const dream = dreams[Math.floor(ctx.variation * dreams.length) % dreams.length]!;
      const away = envelope(p, 0.04, 0.2, 0.76, 0.84);
      const jolt = envelope(p, 0.8, 0.83, 0.86, 0.92);
      return {
        ...NEUTRAL,
        tilt: 0.1 * away + 0.04 * Math.sin(ctx.elapsed * 0.9) * away,
        oy: -0.1 * jolt,
        sy: 1 + 0.12 * jolt,
        swirl: 0.35 * envelope(p, 0.12, 0.25, 0.7, 0.8),
        jitter: 0.6 * jolt,
        breathe: 1 + 0.4 * away,
        breathPeriod: 4 + 2 * away,
        liveliness: 1 - 0.6 * away,
        brightness: 0.85 - 0.12 * envelope(p, 0.1, 0.22, 0.26, 0.4) + 0.1 * envelope(p, 0.3, 0.42, 0.68, 0.8),
        sign: envelope(p, 0.24, 0.44, 0.68, 0.8),
        signText: `#${dream}`,
      };
    }
    case 'shadow-box': {
      // Takes a stance, divides into two small boxers, trades jabs (each one ducks the other's),
      // both lunge at once, bonk back together, and shakes it off.
      const split = envelope(p, 0.1, 0.22, 0.74, 0.8);
      let jab = 0;
      const jabs = [0.27, 0.35, 0.42, 0.5, 0.57, 0.65];
      jabs.forEach((at, i) => {
        jab += (i % 2 ? -1 : 1) * envelope(p, at, at + 0.025, at + 0.04, at + 0.07);
      });
      const bonk = envelope(p, 0.78, 0.8, 0.82, 0.88);
      const shake = envelope(p, 0.86, 0.88, 0.94, 0.98);
      return {
        ...NEUTRAL,
        split,
        jab,
        sx: 1 + 0.1 * envelope(p, 0.02, 0.1, 0.16, 0.22) + 0.25 * bonk,
        sy: 1 - 0.08 * envelope(p, 0.02, 0.1, 0.16, 0.22) - 0.2 * bonk,
        oy: -0.04 * Math.abs(Math.sin(ctx.elapsed * 7)) * split,
        tilt: 0.16 * Math.sin(ctx.elapsed * 22) * shake,
        jitter: 1.4 * bonk,
        liveliness: 1.3,
        brightness: 0.92,
      };
    }
    case 'constellation':
    case 'shape': {
      // Dots drift into a figure on their own, hold it a moment (admiring), then dissolve.
      const key = ctx.intent.caption ?? (ctx.intent.symbol ? `#${ctx.intent.symbol}` : ctx.intent.referenceId ? `#${ctx.intent.referenceId}` : '#star');
      return { ...NEUTRAL, sign: envelope(p, 0.08, 0.3, 0.78, 0.95), signText: key, brightness: 1, liveliness: 0.6 };
    }
  }
  switch (v) {
    case 'firework': {
      // Squat, shoot up, burst wide and bright, then the sign floats in.
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.1, sx: 1.2, sy: 0.75, oy: 0.12 },
          { p: 0.25, sx: 0.35, sy: 1.6, oy: -1.1, brightness: 1 },
          { p: 0.3, sx: 2.6, sy: 2.6, oy: -0.9, jitter: 2.5, brightness: 1 },
          { p: 0.4, sx: 2.2, sy: 2.2, oy: -0.6, jitter: 1 },
          { p: 0.48, sx: 1, sy: 1, oy: 0 },
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
      return { ...pose, sign: envelope(p, 0.48, 0.6, 0.88, 0.98), signText: ctx.intent.caption ?? 'YAY!' };
    }
    case 'ghost': {
      // Floats up, goes dim and wavy, then pops into a BOO!
      const float = envelope(p, 0.05, 0.25, 0.5, 0.56);
      const pose: Pose = {
        ...NEUTRAL,
        oy: -0.35 * float,
        sx: 1 - 0.1 * float,
        sy: 1 + 0.15 * float,
        tilt: 0.2 * Math.sin(ctx.elapsed * 3) * float,
        swirl: 1.2 * float,
        brightness: 0.85 - 0.45 * float + 0.3 * seg(p, 0.55, 0.6),
      };
      return { ...pose, sign: envelope(p, 0.56, 0.62, 0.86, 0.96), signText: ctx.intent.caption ?? 'BOO!' };
    }
    case 'upside-down': {
      const flip = envelope(p, 0.05, 0.25, 0.75, 0.95);
      return {
        ...NEUTRAL,
        tilt: Math.PI * flip,
        oy: -0.25 * envelope(p, 0.05, 0.15, 0.2, 0.25),
        sign: envelope(p, 0.35, 0.45, 0.65, 0.72),
        signText: ctx.intent.caption ?? 'GOTCHA',
      };
    }
    case 'shake-off':
      return keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          ...Array.from({ length: 12 }, (_, i) => ({
            p: 0.08 + i * 0.065,
            tilt: (i % 2 ? 0.35 : -0.35) * (1 - i / 13),
            ox: (i % 2 ? 0.08 : -0.08) * (1 - i / 13),
            sx: 1.08,
            sy: 0.94,
            jitter: 1.5 * (1 - i / 13),
          })),
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
    case 'sunbathe':
      return keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.2, sx: 1.55, sy: 0.45, oy: 0.55, brightness: 1 },
          { p: 0.75, sx: 1.6, sy: 0.42, oy: 0.57, tilt: 0.04, brightness: 1 },
          { p: 0.88, sx: 0.92, sy: 1.15, oy: -0.15 },
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
    case 'thunder-startle':
      return keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.05, sx: 1.3, sy: 1.3, oy: -0.4, jitter: 2.5, brightness: 1 },
          { p: 0.15, sx: 0.65, sy: 0.65, oy: 0.25, jitter: 1.2, brightness: 0.7 },
          { p: 0.7, sx: 0.65, sy: 0.65, oy: 0.25, jitter: 0.6, brightness: 0.7 },
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
    case 'windblown': {
      const gust = envelope(p, 0.05, 0.25, 0.75, 0.95) * (0.8 + 0.2 * Math.sin(ctx.elapsed * 7));
      return { ...NEUTRAL, tilt: -0.45 * gust, ox: 0.35 * gust, sx: 1 + 0.35 * gust, sy: 1 - 0.15 * gust, swirl: -1.5 * gust, jitter: 0.6 * gust };
    }
    case 'fog-peer': {
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.15, sx: 1.15, sy: 0.75, brightness: 0.6 },
          { p: 0.4, sx: 1.15, sy: 0.75, tilt: -0.25, ox: -0.2, brightness: 0.6 },
          { p: 0.7, sx: 1.15, sy: 0.75, tilt: 0.25, ox: 0.2, brightness: 0.6 },
          { p: 1, sx: 1, sy: 1 },
        ],
        NEUTRAL,
      );
      return pose;
    }
  }
  if (v.startsWith('shape-')) {
    // Seasonal Mote-only shapes (snowman, tree, pumpkin): form, a happy bounce, dissolve.
    const bounce = envelope(p, 0.55, 0.6, 0.62, 0.68);
    return { ...NEUTRAL, sign: envelope(p, 0.08, 0.3, 0.8, 0.95), signText: `#${v.slice(6)}`, oy: -0.15 * bounce, brightness: 1, liveliness: 0.6 };
  }
  return null;
}

/** Linear blend between two poses (for crossfading performances). */
export function blendPose(a: Pose, b: Pose, t: number): Pose {
  if (t >= 1) return b;
  if (t <= 0) return a;
  const out = { ...b };
  for (const k of ['ox', 'oy', 'sx', 'sy', 'tilt', 'swirl', 'jitter', 'breathe', 'breathPeriod', 'liveliness', 'brightness', 'smile', 'scout', 'stray', 'puff', 'ring', 'ringSpin', 'highlight', 'highlightPull', 'dim', 'zoom', 'juggle', 'hourglass', 'guest', 'spikes', 'orbit', 'wave', 'reach', 'finders', 'gather', 'split', 'jab'] as const) {
    out[k] = lerp(a[k], b[k], t);
  }
  // A face fades out of the old pose rather than switching to another mid-fade.
  if (a.smile > 0 && b.smile === 0) out.face = a.face;
  // Signs fade out of the old pose rather than snapping.
  if (a.sign > 0 && b.sign === 0) {
    out.sign = a.sign * (1 - t);
    out.signText = a.signText;
  }
  return out;
}
