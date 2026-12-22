import type { AutonomyConfig } from '../../core';
/**
 * Mote's physical tuning. These are Mote-specific (particle) controls; the
 * shared core never sees them. All values are director-tunable in the
 * Laboratory and saved as named presets.
 */
export type MoteTuning = {
  /** Number of particles. Changing it rebuilds the body (same seed → same body). */
  density: number;
  /** 0..1 — how strongly particles hold their place (spring frequency). */
  cohesion: number;
  /** 0..1 — how much the body's center of mass lags and carries momentum. */
  inertia: number;
  /** 0..1 — overshoot and wobble (lower damping). */
  elasticity: number;
  /** 0..1 — internal motion, breathing depth and shimmer. */
  energy: number;
  /** 0..1 — how far apart the dots sit (body size and evenness). */
  spread: number;
  /** 0..1 — how fidgety and bouncy Mote is while idle (hops, spins, wiggles). */
  activity: number;
  /** 0..1 — when Mote moves, a leader dot or two goes first and the rest chase it like a tail. */
  trail: number;
  /** 0..1 — the body turns slowly around its vertical axis, like a spinning ball. */
  spin: number;
  /** 0..1 — while idle, single dots wander off, fade with distance and come back. */
  strays: number;
  /** 0.25..3 — multiplies performance durations (applied by the runtime). */
  timing: number;
  /** 0..1 — look: soft glow around each dot. */
  glow: number;
  /** 0..1 — look: faint lines linking neighbouring dots (graph-style). */
  links: number;
  /** 0..1 — look: colour variety (white → blue-white, a few neon pink/green). */
  colors: number;
  /** Artificial life (M9.3), applied by the runtime: gain on each drive's pull, 0..2. */
  lifeEnergy: number;
  lifeBoredom: number;
  /** Still capped by attention-seeking, whatever the gain. */
  lifeSocial: number;
  /** 0..2 — how much freshness counts. */
  lifeNovelty: number;
  /** Most plays of an everyday habit in any hour. */
  lifeCap: number;
  /** Reduced motion: smaller amplitudes, no jitter, critically damped. */
  reducedMotion: boolean;
};

export interface TuningControl {
  key: keyof MoteTuning & string;
  label: string;
  min: number;
  max: number;
  step: number;
  hint: string;
}

/** Character-specific controls the Laboratory renders generically. */
export const MOTE_TUNING_CONTROLS: TuningControl[] = [
  { key: 'density', label: 'Density', min: 60, max: 400, step: 10, hint: 'particle count' },
  { key: 'cohesion', label: 'Cohesion', min: 0, max: 1, step: 0.01, hint: 'how tightly it holds its shape' },
  { key: 'inertia', label: 'Inertia', min: 0, max: 1, step: 0.01, hint: 'how much the body lags and carries momentum' },
  { key: 'elasticity', label: 'Elasticity', min: 0, max: 1, step: 0.01, hint: 'overshoot and wobble' },
  { key: 'energy', label: 'Energy', min: 0, max: 1, step: 0.01, hint: 'internal motion and breathing' },
  { key: 'spread', label: 'Spread', min: 0, max: 1, step: 0.01, hint: 'how far apart the dots sit' },
  { key: 'activity', label: 'Idle activity', min: 0, max: 1, step: 0.01, hint: 'bounce and fidgets while idle' },
  { key: 'strays', label: 'Idle strays', min: 0, max: 1, step: 0.01, hint: 'dots that wander off while idle' },
  { key: 'spin', label: 'Spin', min: 0, max: 1, step: 0.01, hint: 'turns like a slowly spinning sphere' },
  { key: 'trail', label: 'Trail', min: 0, max: 1, step: 0.01, hint: 'leaders go first, the rest chase like a tail' },
  { key: 'timing', label: 'Timing', min: 0.5, max: 2, step: 0.05, hint: 'performance duration multiplier' },
  { key: 'glow', label: 'Glow', min: 0, max: 1, step: 0.01, hint: 'soft light around each dot' },
  { key: 'links', label: 'Links', min: 0, max: 1, step: 0.01, hint: 'lines between neighbouring dots' },
  { key: 'colors', label: 'Colour variety', min: 0, max: 1, step: 0.01, hint: 'blue-white range and a few neon dots' },
  { key: 'lifeEnergy', label: 'Life · energy pull', min: 0, max: 2, step: 0.05, hint: 'how much energy sways which habit (and how often)' },
  { key: 'lifeBoredom', label: 'Life · boredom pull', min: 0, max: 2, step: 0.05, hint: 'how much boredom sways which habit' },
  { key: 'lifeSocial', label: 'Life · social pull', min: 0, max: 2, step: 0.05, hint: 'how much time alone sways which habit (capped by attention-seeking 20)' },
  { key: 'lifeNovelty', label: 'Life · novelty', min: 0, max: 2, step: 0.05, hint: 'preference for habits it hasn’t done lately' },
  { key: 'lifeCap', label: 'Life · hourly cap', min: 2, max: 40, step: 1, hint: 'most plays of one everyday habit in an hour' },
];

export const DEFAULT_TUNING: MoteTuning = {
  density: 300,
  cohesion: 0.6,
  inertia: 0.5,
  elasticity: 0.55,
  energy: 0.65,
  spread: 0.6,
  activity: 0.7,
  trail: 0.6,
  spin: 0.4,
  strays: 0.6,
  timing: 1,
  glow: 0.5,
  links: 0.5,
  colors: 0.5,
  lifeEnergy: 1,
  lifeBoredom: 1,
  lifeSocial: 1,
  lifeNovelty: 1,
  lifeCap: 12,
  reducedMotion: false,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Validate/sanitize tuning from an untrusted source (localStorage, imported JSON). */
export function sanitizeTuning(raw: unknown, fallback: MoteTuning = DEFAULT_TUNING): MoteTuning {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: MoteTuning = { ...fallback };
  for (const c of MOTE_TUNING_CONTROLS) {
    const v = r[c.key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      (out[c.key] as number) = clamp(v, c.min, c.max);
    }
  }
  out.density = Math.round(out.density);
  out.lifeCap = Math.round(out.lifeCap);
  if (typeof r.reducedMotion === 'boolean') out.reducedMotion = r.reducedMotion;
  return out;
}

/** The artificial-life part of the tuning, for the runtime (M9.3). */
export function autonomyFromTuning(t: MoteTuning): Partial<AutonomyConfig> {
  return {
    driveGain: { energy: t.lifeEnergy, boredom: t.lifeBoredom, social: t.lifeSocial },
    // Energy's gain also widens or narrows how much it changes the habit rate around 1×.
    energyRate: [1 - 0.4 * t.lifeEnergy, 1 + 0.4 * t.lifeEnergy],
    noveltyWeight: t.lifeNovelty,
    maxPerHour: t.lifeCap,
  };
}
