/**
 * A character-neutral render list for nonverbal sound: tiny scheduled grains.
 * A character composes grains however it likes; a host player only schedules
 * them. Nothing here knows about particles, Mote or Web Audio.
 */
export type GrainWave = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'noise';

export interface SoundGrain {
  /** Start time from the beginning of the utterance, in ms. */
  atMs: number;
  durMs: number;
  /** Oscillator frequency; for noise, the band-pass centre. */
  hz: number;
  /** End frequency for a gliding grain (absent: steady). */
  toHz?: number;
  /** Peak gain before the master volume, 0..1. */
  gain: number;
  /** Stereo position, -1..1. */
  pan: number;
  wave: GrainWave;
  /** Band-pass resonance for noise grains. */
  q?: number;
  /**
   * Vocal-tract resonances (at most 3): the source is shaped through parallel
   * band-pass filters, which is what makes a buzz sound like a vowel.
   */
  formants?: Formant[];
}

export interface Formant {
  hz: number;
  q: number;
  gain: number;
}

export interface Utterance {
  /** What it means (the intent it voices). */
  kind: string;
  grains: SoundGrain[];
  durationMs: number;
  /** Readable text equivalent, always shown alongside the sound. */
  caption: string;
}

/** Hard bounds every player must respect, whoever composed the grains. */
export const SOUND_LIMITS = { maxGrains: 900, maxDurationMs: 4000, minHz: 40, maxHz: 12000 } as const;

/** Clamp and drop anything out of bounds; a player schedules only what this returns. */
export function boundUtterance(u: Utterance): Utterance {
  const fin = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
  const grains = u.grains
    .filter((g) => Number.isFinite(g.atMs) && g.atMs >= 0 && g.atMs < SOUND_LIMITS.maxDurationMs)
    .slice(0, SOUND_LIMITS.maxGrains)
    .map((g) => ({
      ...g,
      durMs: fin(g.durMs, 1, 1000, 20),
      hz: fin(g.hz, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz, 440),
      toHz: g.toHz === undefined ? undefined : fin(g.toHz, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz, g.hz),
      gain: fin(g.gain, 0, 1, 0),
      pan: fin(g.pan, -1, 1, 0),
      q: g.q === undefined ? undefined : fin(g.q, 0.1, 40, 4),
      ...(g.formants
        ? {
            formants: g.formants.slice(0, 3).map((f) => ({
              hz: fin(f.hz, SOUND_LIMITS.minHz, SOUND_LIMITS.maxHz, 500),
              q: fin(f.q, 0.1, 40, 5),
              gain: fin(f.gain, 0, 2, 0),
            })),
          }
        : {}),
    }));
  return { ...u, grains, durationMs: fin(u.durationMs, 0, SOUND_LIMITS.maxDurationMs, 0) };
}
