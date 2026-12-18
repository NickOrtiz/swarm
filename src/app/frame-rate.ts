import type { RuntimeState } from '../core';

/**
 * How often to draw, for views that stay on screen for a long time (the
 * companion view; later the desktop overlay). COMPANIONSHIP.md item 53: slower
 * when nothing much is happening, full rate whenever something is.
 *
 * Host-neutral and pure, so it can be tested and reused by any shell. The
 * simulation itself is unaffected: the body steps on a fixed timestep and only
 * the number of drawn frames changes.
 */
export interface FrameRateInput {
  state: RuntimeState;
  /** Milliseconds since the owner last moved, pressed or typed. */
  sinceInputMs: number;
  /** Milliseconds since the runtime last changed state. */
  sinceStateMs: number;
  reducedMotion: boolean;
  /** The character is going somewhere (wandering): always full rate. */
  moving?: boolean;
}

/** Full rate: the display's own refresh (requestAnimationFrame is not throttled). */
export const FULL_FPS = 60;
/** Awake but nothing going on: quiet breathing. */
export const IDLE_FPS = 30;
/** Asleep, or privacy-stopped: almost still. */
export const REST_FPS = 15;
/** Stay at full rate this long after any input or state change, so reactions never look choppy. */
export const SETTLE_MS = 2500;

const RESTING: ReadonlySet<RuntimeState> = new Set(['dormant', 'stopped']);
/** Quiet states where the body barely moves: breathing, a draining hourglass, a held note. */
const QUIET: ReadonlySet<RuntimeState> = new Set(['idle', 'focus', 'tuning']);

export function pickFrameRate(i: FrameRateInput): number {
  if (i.moving || i.sinceInputMs < SETTLE_MS || i.sinceStateMs < SETTLE_MS) return FULL_FPS;
  if (RESTING.has(i.state)) return REST_FPS;
  if (QUIET.has(i.state)) return i.reducedMotion ? REST_FPS : IDLE_FPS;
  return FULL_FPS;
}
