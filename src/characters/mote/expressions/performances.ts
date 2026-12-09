import type { ExpressionIntent } from '../../../core';

/**
 * Mote's performances: pure functions from (intent, time, context) to a Pose.
 * The particle body turns a Pose into per-particle targets and physics.
 * Keep these free of rendering and randomness so they're easy to tune and test.
 */
export interface Pose {
  /** Center-of-mass target offset from the anchor, world units (y down). */
  ox: number;
  oy: number;
  sx: number;
  sy: number;
  /** Lean, radians (positive = clockwise). */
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
  /** 0..1 — temporary smile formation. */
  smile: number;
  /** 0..1 — how far scouts venture toward the focus. */
  scout: number;
  /** 0..1 — how far the stray particle has wandered. */
  stray: number;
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
  scout: 0,
  stray: 0,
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

type Key = { p: number } & Partial<Pick<Pose, 'ox' | 'oy' | 'sx' | 'sy' | 'tilt' | 'jitter' | 'swirl' | 'brightness'>>;
const NUMERIC_KEYS = ['ox', 'oy', 'sx', 'sy', 'tilt', 'jitter', 'swirl', 'brightness'] as const;

/** Smoothly interpolate keyframes; unspecified fields fall back to `base`. */
function keyframes(p: number, keys: Key[], base: Pose): Pose {
  const out = { ...base };
  for (const field of NUMERIC_KEYS) {
    const track = keys.map((k) => ({ p: k.p, v: k[field] ?? base[field] }));
    let v = track[0]!.v;
    for (let i = 0; i < track.length - 1; i++) {
      const a = track[i]!;
      const b = track[i + 1]!;
      if (p >= a.p && p <= b.p) {
        v = lerp(a.v, b.v, smooth((p - a.p) / (b.p - a.p || 1)));
        break;
      }
      if (p > b.p) v = b.v;
    }
    out[field] = v;
  }
  return out;
}

// ── performances ───────────────────────────────────────────────────────────

export function performPose(ctx: PerformanceContext): Pose {
  const { intent } = ctx;
  const p = ctx.progress ?? 0;
  switch (intent.kind) {
    case 'idle':
      return NEUTRAL;
    case 'rest':
      return intent.variant === 'privacy'
        ? { ...NEUTRAL, sx: 0.5, sy: 0.5, oy: 0.2, breathe: 0, liveliness: 0, brightness: 0.28 }
        : { ...NEUTRAL, sx: 0.62, sy: 0.48, oy: 0.4, breathe: 0.5, breathPeriod: 7, liveliness: 0.12, brightness: 0.42 };
    case 'wake':
      // Gather, expand, shake loose, settle.
      return keyframes(
        p,
        [
          { p: 0, sx: 0.62, sy: 0.48, oy: 0.4, brightness: 0.45 },
          { p: 0.18, sx: 0.5, sy: 0.42, oy: 0.45, brightness: 0.6 },
          { p: 0.45, sx: 1.3, sy: 1.5, oy: -0.35, brightness: 1 },
          { p: 0.55, sx: 1.15, sy: 1.1, oy: -0.1, jitter: 0.7, tilt: 0.12 },
          { p: 0.68, sx: 1.12, sy: 1.08, jitter: 0.6, tilt: -0.12 },
          { p: 0.8, sx: 1.02, sy: 0.98, jitter: 0.05, tilt: 0.03 },
          { p: 1, sx: 1, sy: 1, oy: 0, jitter: 0, tilt: 0, brightness: 0.85 },
        ],
        NEUTRAL,
      );
    case 'notice':
      return noticePose(ctx);
    case 'attend': {
      const lean = ctx.focus ? towards(ctx.focus, 0.18) : { x: 0, y: -0.12 };
      return { ...NEUTRAL, sx: 0.84, sy: 0.84, ox: lean.x, oy: lean.y, breathe: 0.5, liveliness: 0.5, brightness: 1 };
    }
    case 'celebrate': {
      const pose = keyframes(
        p,
        [
          { p: 0, sx: 1, sy: 1 },
          { p: 0.12, sx: 1.2, sy: 0.76, oy: 0.18 },
          { p: 0.3, sx: 0.86, sy: 1.25, oy: -0.95, swirl: 2.2, brightness: 1 },
          { p: 0.48, sx: 1.22, sy: 0.78, oy: 0.12, swirl: 1.2 },
          { p: 0.6, sx: 0.96, sy: 1.08, oy: -0.3, swirl: 0 },
          { p: 0.72, sx: 1.04, sy: 0.97, oy: 0 },
          { p: 1, sx: 1, sy: 1, oy: 0, brightness: 0.85 },
        ],
        NEUTRAL,
      );
      return { ...pose, smile: envelope(p, 0.52, 0.62, 0.84, 0.95) };
    }
    case 'play':
      return playPose(ctx);
    case 'warn':
      // Clear, restrained, no comedy: no jitter, swirl or bounce.
      return { ...NEUTRAL, sx: 0.9, sy: 0.9, brightness: 1, liveliness: 0.3, sign: seg(ctx.elapsed, 0.1, 0.6), signText: intent.caption ?? '!' };
    case 'uncertain':
      return { ...NEUTRAL, tilt: 0.12, sign: seg(ctx.elapsed, 0.2, 0.8), signText: '?' };
    case 'think':
      return { ...NEUTRAL, sx: 0.9, sy: 0.9, swirl: 0.8, liveliness: 0.6 };
  }
}

function towards(v: { x: number; y: number }, max: number) {
  const d = Math.hypot(v.x, v.y) || 1;
  const m = Math.min(max, d * 0.15);
  return { x: (v.x / d) * m, y: (v.y / d) * m };
}

function noticePose(ctx: PerformanceContext): Pose {
  const f = ctx.focus;
  if (!f) return { ...NEUTRAL, tilt: 0.1 };
  const lean = towards(f, 0.32);
  // Lean the top toward the focus: lean right → clockwise tilt.
  const tilt = Math.max(-0.32, Math.min(0.32, f.x * 0.08));
  // Cautious approach: ramp in, then hesitate back and forth.
  const ramp = seg(ctx.elapsed, 0.25, 1.1);
  const hesitate = 0.75 + 0.25 * Math.sin(ctx.elapsed * 2.6);
  return { ...NEUTRAL, ox: lean.x, oy: lean.y, sx: 1.03, sy: 1.03, tilt, brightness: 0.95, scout: ramp * hesitate };
}

function playPose(ctx: PerformanceContext): Pose {
  const p = ctx.progress ?? 0;
  const v = ctx.intent.variant;
  if (v === 'stray-particle') {
    // A dot wanders off; Mote notices (lean), then retrieves it.
    const stray = envelope(p, 0.02, 0.5, 0.62, 0.95);
    const notice = envelope(p, 0.38, 0.5, 0.85, 1);
    const d = ctx.strayDir;
    return {
      ...NEUTRAL,
      stray,
      tilt: d.x * 0.18 * notice,
      ox: d.x * 0.12 * notice,
      oy: d.y * 0.12 * notice,
      sx: 1 + 0.04 * notice,
    };
  }
  const text = ctx.intent.caption ?? '?';
  if (v === 'collapse-sign') {
    const pose = keyframes(
      p,
      [
        { p: 0, sx: 1, sy: 1 },
        { p: 0.12, sx: 1.4, sy: 0.32, oy: 0.65, brightness: 0.6 },
        { p: 0.3, sx: 1.4, sy: 0.32, oy: 0.65, brightness: 0.6 },
        { p: 0.42, sx: 1, sy: 1, oy: 0, brightness: 0.95 },
        { p: 1, sx: 1, sy: 1 },
      ],
      NEUTRAL,
    );
    return { ...pose, sign: envelope(p, 0.42, 0.55, 0.85, 0.97), signText: text };
  }
  // Default sign gag: small anticipation, form the sign, hold, dissolve.
  const pose = keyframes(
    p,
    [
      { p: 0, sx: 1, sy: 1 },
      { p: 0.1, sx: 0.82, sy: 0.82, brightness: 1 },
      { p: 0.2, sx: 1, sy: 1 },
      { p: 1, sx: 1, sy: 1, brightness: 0.85 },
    ],
    NEUTRAL,
  );
  return { ...pose, sign: envelope(p, 0.1, 0.24, 0.82, 0.96), signText: text };
}

/** Linear blend between two poses (for crossfading performances). */
export function blendPose(a: Pose, b: Pose, t: number): Pose {
  if (t >= 1) return b;
  if (t <= 0) return a;
  const out = { ...b };
  for (const k of ['ox', 'oy', 'sx', 'sy', 'tilt', 'swirl', 'jitter', 'breathe', 'breathPeriod', 'liveliness', 'brightness', 'smile', 'scout', 'stray'] as const) {
    out[k] = lerp(a[k], b[k], t);
  }
  // Signs fade out of the old pose rather than snapping.
  if (a.sign > 0 && b.sign === 0) {
    out.sign = a.sign * (1 - t);
    out.signText = a.signText;
  }
  return out;
}
