import type { ExpressionIntent, FocusPoint } from './intents';

/**
 * Minimal contract every embodiment (and the text test double) implements.
 * The runtime owns timing and arbitration; an embodiment only decides how an
 * intent looks or reads. Physical stepping/rendering is embodiment-specific
 * and is driven by the host, not by this contract.
 */
export interface IntentSink {
  perform(intent: ExpressionIntent): void;
  cancel(requestId: string): void;
  /** Continuous attention target updates while an intent is active (null = none). */
  setFocus(focus: FocusPoint | null): void;
}

export interface Embodiment extends IntentSink {
  dispose(): void;
}

/**
 * A figure a guest character asks a particle body to form, as plain data
 * (body units, centred on the body; y grows downward). The host body decides
 * how its particles travel there; the guest only says where, how bright and
 * what colour. Never executable, never model-written.
 */
export interface Formation {
  /** Slots for n particles, most important first (a body with fewer particles uses the first ones). */
  slots(n: number): FormationSlot[];
  /** Soft light behind the figure. */
  glow: readonly [number, number, number];
  /**
   * Radius (body units) at the centre that the light behind the figure leaves
   * unlit: a figure built around an absence, such as a black hole. Default 0.
   */
  hole?: number;
  /**
   * How a slot lives over time: where it is and how bright, given the clock,
   * the guest's voice level and the motion scale. Pure and deterministic,
   * written in the guest's own (director-owned) module, never by a model.
   * The host body still decides how its particles travel to the result.
   * Absent = the slot stays still and brightens with the voice by its `pulse`.
   */
  animate?(slot: FormationSlot, frame: FigureFrame): FigurePose;
}

/** What a formation's animation is told each frame. */
export interface FigureFrame {
  /** Seconds since the host body started. */
  t: number;
  /** 0..1: the guest's activity level (its predicted speech loudness). */
  voice: number;
  /** Motion scale: 1 normally, much smaller with reduced motion. Light may still change. */
  motion: number;
  /** A stable per-particle id, for deterministic per-dot variation. */
  id: number;
}

export interface FigurePose {
  x: number;
  y: number;
  /** Brightness multiplier. */
  lum: number;
}

export interface FormationSlot {
  x: number;
  y: number;
  /** Brightness multiplier (1 = normal). */
  lum: number;
  rgb: readonly [number, number, number];
  /** 0..1: how strongly this slot brightens with the guest's activity level (e.g. speech). */
  pulse: number;
}
