import type { MusicMood } from '../core';
import type { AudioFeatures, AudioFrame } from './audio';

/**
 * Coarse music mood from features Swarm already computes: onset rate (tempo /
 * busyness) and spectral tilt (treble vs bass, from raw band powers). It is a
 * heuristic for expression, not a genre classifier, and it never leaves the
 * device. A new mood must persist before it is reported (hysteresis).
 */
export interface MoodOptions {
  windowMs: number;
  /** Minimum audio before a first mood is reported. */
  warmupMs: number;
  /** A different mood must hold this long to replace the current one. */
  holdMs: number;
}

export const DEFAULT_MOOD: MoodOptions = { windowMs: 4000, warmupMs: 4000, holdMs: 3500 };

const toDb = (p: number) => 10 * Math.log10(Math.max(p, 1e-12));

export class MoodTracker {
  private readonly opt: MoodOptions;
  private t = 0;
  private heard = 0;
  private beats: number[] = [];
  private tilt = NaN;
  private mood: MusicMood | null = null;
  private candidate: MusicMood | null = null;
  private candidateSince = 0;

  constructor(options: Partial<MoodOptions> = {}) {
    this.opt = { ...DEFAULT_MOOD, ...options };
  }

  get current(): MusicMood | null {
    return this.mood;
  }

  /** Latest raw measurements (for the Laboratory). */
  get stats(): { beatsPerSecond: number; tiltDb: number } {
    return { beatsPerSecond: this.beats.length / (this.opt.windowMs / 1000), tiltDb: Number.isNaN(this.tilt) ? 0 : this.tilt };
  }

  reset(): void {
    this.heard = 0;
    this.beats = [];
    this.tilt = NaN;
    this.mood = null;
    this.candidate = null;
  }

  /** Feed one frame; returns the new mood when it changes. */
  push(frame: AudioFrame, features: AudioFeatures, dtMs: number): MusicMood | undefined {
    this.t += dtMs;
    if (!features.active) {
      if (this.mood !== null && this.heard > 0) this.reset();
      return undefined;
    }
    this.heard += dtMs;
    if (features.beat) this.beats.push(this.t);
    while (this.beats.length && this.beats[0]! < this.t - this.opt.windowMs) this.beats.shift();
    const tiltNow = toDb(frame.high) - toDb(frame.bass);
    const k = 1 - Math.exp(-dtMs / 2000);
    this.tilt = Number.isNaN(this.tilt) ? tiltNow : this.tilt + (tiltNow - this.tilt) * k;
    if (this.heard < this.opt.warmupMs) return undefined;

    const next = classifyMood(this.stats.beatsPerSecond, this.tilt);
    if (next === this.mood) {
      this.candidate = null;
      return undefined;
    }
    if (next !== this.candidate) {
      this.candidate = next;
      this.candidateSince = this.t;
    }
    if (this.mood === null || this.t - this.candidateSince >= this.opt.holdMs) {
      this.mood = next;
      this.candidate = null;
      return next;
    }
    return undefined;
  }
}

/** Pure classifier; thresholds calibrated against the synthetic styles (see tests). */
export function classifyMood(beatsPerSecond: number, tiltDb: number): MusicMood {
  if (tiltDb > 2) return 'bright'; // treble-forward: twinkly, light
  if (beatsPerSecond < 1.3) return 'chill'; // sparse, slow
  if (beatsPerSecond >= 4.6 && tiltDb < -8) return 'heavy'; // dense and bottom-heavy
  if (beatsPerSecond >= 2.4 && tiltDb > -8) return 'upbeat'; // busy and crisp
  return 'groove';
}
