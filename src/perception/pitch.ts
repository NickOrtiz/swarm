/**
 * Pitch detection and a guitar tuner. Pure and host-free.
 *
 * Privacy: the host passes a short window of samples (tens of milliseconds)
 * that is analysed in place and dropped. Nothing is stored or sent; only the
 * resulting frequency leaves this module.
 */

export interface Pitch {
  hz: number;
  /** 0..1: how periodic the window is (1 = a clean tone). */
  clarity: number;
}

/** Guitar range with headroom: below drop-C (65 Hz) to a high E at the 17th fret. */
export const PITCH_RANGE = { minHz: 60, maxHz: 1400 } as const;
const YIN_THRESHOLD = 0.15;

/**
 * YIN fundamental-frequency estimate (de Cheveigné & Kawahara, 2002) on a
 * window of samples. Decimates high sample rates by 2 to stay cheap enough for
 * every frame. Returns null for silence, noise or anything out of range.
 */
export function detectPitch(samples: ArrayLike<number>, sampleRate: number, minRms = 0.006): Pitch | null {
  let x: ArrayLike<number> = samples;
  let sr = sampleRate;
  if (sr > 32_000) {
    const half = new Float32Array(Math.floor(samples.length / 2));
    for (let i = 0; i < half.length; i++) half[i] = (samples[2 * i]! + samples[2 * i + 1]!) / 2;
    x = half;
    sr /= 2;
  }
  let energy = 0;
  for (let i = 0; i < x.length; i++) energy += x[i]! * x[i]!;
  if (Math.sqrt(energy / x.length) < minRms) return null;

  const maxLag = Math.min(Math.floor(sr / PITCH_RANGE.minHz), Math.floor(x.length / 2));
  const minLag = Math.max(2, Math.floor(sr / PITCH_RANGE.maxHz));
  const w = x.length - maxLag;
  if (w < 32) return null;
  const d = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let j = 0; j < w; j++) {
      const diff = x[j]! - x[j + tau]!;
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  // Cumulative mean normalized difference.
  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += d[tau]!;
    cmnd[tau] = running > 0 ? (d[tau]! * tau) / running : 1;
  }
  let tau = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t]! < YIN_THRESHOLD) {
      while (t + 1 <= maxLag && cmnd[t + 1]! < cmnd[t]!) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  // Parabolic interpolation around the minimum for sub-sample accuracy.
  let better = tau;
  if (tau > 1 && tau < maxLag) {
    const a = cmnd[tau - 1]!;
    const b = cmnd[tau]!;
    const c = cmnd[tau + 1]!;
    const den = a + c - 2 * b;
    if (den !== 0) better = tau + (a - c) / (2 * den);
  }
  const hz = sr / better;
  if (hz < PITCH_RANGE.minHz || hz > PITCH_RANGE.maxHz) return null;
  return { hz, clarity: Math.max(0, Math.min(1, 1 - cmnd[tau]!)) };
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export type NoteName = (typeof NAMES)[number];

export interface Note {
  name: NoteName;
  octave: number;
  /** MIDI note number (A4 = 69). */
  midi: number;
  /** Deviation from the note, in cents (−50..+50). */
  cents: number;
}

/** Nearest equal-tempered note to a frequency (A4 = 440 Hz by default). */
export function noteOf(hz: number, a4 = 440): Note {
  const exact = 69 + 12 * Math.log2(hz / a4);
  const midi = Math.round(exact);
  return { name: NAMES[((midi % 12) + 12) % 12]!, octave: Math.floor(midi / 12) - 1, midi, cents: Math.round((exact - midi) * 100) };
}

/** Standard guitar tuning, low to high. */
export const STANDARD_TUNING = [
  { string: 6, label: 'E2', midi: 40 },
  { string: 5, label: 'A2', midi: 45 },
  { string: 4, label: 'D3', midi: 50 },
  { string: 3, label: 'G3', midi: 55 },
  { string: 2, label: 'B3', midi: 59 },
  { string: 1, label: 'E4', midi: 64 },
] as const;

export interface TunerReading {
  /** A stable note is being heard. */
  active: boolean;
  note: Note | null;
  hz: number | null;
  /** The nearest open string in standard tuning, if within a few semitones. */
  string: (typeof STANDARD_TUNING)[number] | null;
  /** Held within ±IN_TUNE_CENTS for long enough. */
  inTune: boolean;
}

export const IN_TUNE_CENTS = 5;
const IN_TUNE_HOLD_MS = 400;
const HOLD_MS = 700;
const MIN_CLARITY = 0.8;

/**
 * Steadies raw pitch estimates into what a tuner should show: a median of the
 * last few readings (octave slips and pick noise drop out), a short hold so
 * the display doesn't flicker as a note decays, and "in tune" only after the
 * needle has stayed centred for a moment.
 */
export class TunerTracker {
  private recent: number[] = [];
  private lastHeard = -Infinity;
  private now = 0;
  private centredSince: number | null = null;
  private reading: TunerReading = { active: false, note: null, hz: null, string: null, inTune: false };

  constructor(private readonly a4 = 440) {}

  push(pitch: Pitch | null, dtMs: number): TunerReading {
    this.now += dtMs;
    if (pitch && pitch.clarity >= MIN_CLARITY) {
      // A jump of more than a semitone starts a new note (a different string, or a new pluck).
      const last = this.recent.at(-1);
      if (last !== undefined && Math.abs(12 * Math.log2(pitch.hz / last)) > 1) this.recent = [];
      this.recent.push(pitch.hz);
      if (this.recent.length > 5) this.recent.shift();
      this.lastHeard = this.now;
    }
    if (this.now - this.lastHeard > HOLD_MS) {
      this.recent = [];
      this.centredSince = null;
      this.reading = { active: false, note: null, hz: null, string: null, inTune: false };
      return this.reading;
    }
    if (!this.recent.length) return this.reading;
    const hz = [...this.recent].sort((a, b) => a - b)[Math.floor(this.recent.length / 2)]!;
    const note = noteOf(hz, this.a4);
    if (Math.abs(note.cents) <= IN_TUNE_CENTS) this.centredSince ??= this.now;
    else this.centredSince = null;
    const exact = 69 + 12 * Math.log2(hz / this.a4);
    const nearest = [...STANDARD_TUNING].sort((a, b) => Math.abs(a.midi - exact) - Math.abs(b.midi - exact))[0]!;
    this.reading = {
      active: true,
      note,
      hz,
      string: Math.abs(nearest.midi - exact) <= 2.5 ? nearest : null,
      inTune: this.centredSince !== null && this.now - this.centredSince >= IN_TUNE_HOLD_MS,
    };
    return this.reading;
  }

  reset(): void {
    this.recent = [];
    this.centredSince = null;
    this.lastHeard = -Infinity;
    this.reading = { active: false, note: null, hz: null, string: null, inTune: false };
  }
}

/** "E2 · in tune", "A2 · 12 cents flat", "D3 · 4 cents sharp". */
export function describeReading(r: TunerReading): string {
  if (!r.active || !r.note) return 'Listening for a note…';
  const n = `${r.note.name}${r.note.octave}`;
  if (r.inTune) return `${n} · in tune`;
  const c = r.note.cents;
  if (c === 0) return `${n} · right on`;
  return `${n} · ${Math.abs(c)} cent${Math.abs(c) === 1 ? '' : 's'} ${c < 0 ? 'flat' : 'sharp'}`;
}
