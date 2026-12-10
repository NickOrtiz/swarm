import type { Utterance } from '../../../communication/sound';

/**
 * Turns an utterance's grains into a motion envelope, so Mote's body moves
 * with the exact sound it makes (whatever composed it). Pure and seeded only
 * by its input: the same utterance always moves the same way.
 */
export interface VoiceFrame {
  /** Loudness, 0..1 (normalized to the utterance's peak). */
  level: number;
  /** Pitch relative to the utterance's own centre, -1 (an octave down) .. 1 (up). */
  pitch: number;
  /** Share of noisy, percussive energy, 0..1. */
  fizz: number;
}

export interface VoiceTrack {
  readonly stepMs: number;
  readonly frames: readonly VoiceFrame[];
  /** Times (ms) of syllable attacks: sharp rises in loudness. */
  readonly onsets: readonly number[];
  readonly durationMs: number;
}

const STEP_MS = 10;
/** A buzzing pulse train (a fart, a burp) shakes the body, but not on every pulse. */
const MIN_ONSET_GAP_MS = 90;

export function voiceTrack(u: Utterance): VoiceTrack {
  const n = Math.max(1, Math.ceil(u.durationMs / STEP_MS) + 1);
  const energy = new Float64Array(n);
  const noise = new Float64Array(n);
  const logHz = new Float64Array(n);
  let wSum = 0;
  let centre = 0;
  for (const g of u.grains) {
    const a = Math.floor(g.atMs / STEP_MS);
    const b = Math.min(n - 1, Math.floor((g.atMs + g.durMs) / STEP_MS));
    const lh = Math.log2(g.wave === 'noise' ? g.hz / 2 : g.hz);
    for (let i = Math.max(0, a); i <= b; i++) {
      energy[i] = energy[i]! + g.gain;
      if (g.wave === 'noise') noise[i] = noise[i]! + g.gain;
      else logHz[i] = logHz[i]! + g.gain * lh;
    }
    if (g.wave !== 'noise') {
      wSum += g.gain * g.durMs;
      centre += g.gain * g.durMs * lh;
    }
  }
  centre = wSum > 0 ? centre / wSum : 0;
  const peak = Math.max(1e-6, ...energy);
  const frames: VoiceFrame[] = [];
  for (let i = 0; i < n; i++) {
    const tonal = energy[i]! - noise[i]!;
    const lh = tonal > 1e-6 ? logHz[i]! / tonal : centre;
    frames.push({
      level: Math.min(1, energy[i]! / peak),
      pitch: Math.max(-1, Math.min(1, lh - centre)),
      fizz: energy[i]! > 1e-6 ? Math.min(1, noise[i]! / energy[i]!) : 0,
    });
  }
  // Light smoothing so the body follows the phrase, not each grain.
  for (let i = 1; i < n; i++) {
    const p = frames[i - 1]!;
    const f = frames[i]!;
    f.level = p.level + (f.level - p.level) * 0.6;
    f.pitch = p.pitch + (f.pitch - p.pitch) * 0.5;
  }
  const onsets: number[] = [];
  // An attack is a sharp rise after a dip, so quick back-to-back syllables each count.
  // Read it from a 30 ms average: syllables, not the ripple of a purr's pulses.
  const avg = frames.map((_, i) => {
    let sum = 0;
    let k = 0;
    for (let j = Math.max(0, i - 2); j <= i; j++, k++) sum += frames[j]!.level;
    return sum / k;
  });
  let armed = true;
  let peakSince = 0;
  for (let i = 1; i < n; i++) {
    const level = avg[i]!;
    const rise = level - avg[i - 1]!;
    if (armed && rise > 0.08 && level > 0.3 && i * STEP_MS - (onsets.at(-1) ?? -1e9) >= MIN_ONSET_GAP_MS) {
      onsets.push(i * STEP_MS);
      armed = false;
      peakSince = level;
    } else if (!armed) {
      peakSince = Math.max(peakSince, level);
      if (level < peakSince * 0.6) armed = true;
    }
  }
  return { stepMs: STEP_MS, frames, onsets, durationMs: u.durationMs };
}

const SILENT: VoiceFrame = { level: 0, pitch: 0, fizz: 0 };

export function sampleTrack(t: VoiceTrack, ms: number): VoiceFrame {
  if (ms < 0 || ms > t.durationMs + 60) return SILENT;
  const x = ms / t.stepMs;
  const i = Math.min(t.frames.length - 1, Math.floor(x));
  const a = t.frames[i]!;
  const b = t.frames[Math.min(t.frames.length - 1, i + 1)]!;
  const f = x - i;
  // Release: fade over the last 60 ms after the sound ends.
  const tail = ms > t.durationMs ? 1 - (ms - t.durationMs) / 60 : 1;
  return {
    level: (a.level + (b.level - a.level) * f) * tail,
    pitch: a.pitch + (b.pitch - a.pitch) * f,
    fizz: a.fizz + (b.fizz - a.fizz) * f,
  };
}
