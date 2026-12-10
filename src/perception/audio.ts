/**
 * Host-neutral audio perception. A host (browser microphone, synthetic mock,
 * later a native adapter) supplies raw frames; this module turns them into
 * smoothed, normalized features and a hysteresis-filtered presence signal.
 *
 * Privacy: only band energies, RMS and (in tuner mode) a detected pitch are
 * handled here, never samples. Nothing is stored, and nothing in this module
 * touches the network or a model.
 */

/** One analysis frame. Band values are linear power (any consistent scale). */
export interface AudioFrame {
  rms: number;
  bass: number;
  mid: number;
  high: number;
  /** Tuner mode only: the detected pitch of this frame (null = none heard). */
  pitch?: { hz: number; clarity: number } | null;
}

/** Normalized features for continuous expression (0..1 unless noted). */
export interface AudioFeatures {
  level: number;
  bass: number;
  mid: number;
  high: number;
  /** Onset envelope: jumps to 1 on a detected transient and decays. */
  onset: number;
  /** True only on the frame a transient is detected. */
  beat: boolean;
  /** Hysteresis-filtered sustained-sound flag. */
  active: boolean;
}

/** A source of frames, e.g. a microphone or a synthetic generator. */
export interface AudioSource {
  readonly kind: 'microphone' | 'synthetic';
  /** What the source was opened for: music (bands, onsets) or the tuner (also pitch). */
  readonly purpose?: 'music' | 'tuner';
  readonly label: string;
  /** True for generated (mock) audio. */
  readonly mock: boolean;
  /** True once the source has ended on its own (e.g. device unplugged). */
  readonly ended: boolean;
  read(dtMs: number): AudioFrame | null;
  stop(): void;
}

/** Optional embodiment capability: continuous audio-driven expression. */
export interface AudioReactive {
  setAudioFeatures(features: AudioFeatures | null): void;
}

export const SILENT: AudioFeatures = { level: 0, bass: 0, mid: 0, high: 0, onset: 0, beat: false, active: false };

export interface ExtractorOptions {
  /** Sound must exceed the noise floor by this many dB to count as present. */
  presenceOnDb: number;
  /** ...and drop below this margin to count as silence. */
  presenceOffDb: number;
  /** Sustained sound needed before presence turns on (hysteresis). */
  presenceOnMs: number;
  /** Sustained silence needed before presence turns off (fade). */
  presenceOffMs: number;
  /** Below this absolute level, it is silence whatever the floor. */
  absoluteFloorDb: number;
  /** Spectral-flux threshold (dB) for an onset. */
  onsetThresholdDb: number;
  onsetRefractoryMs: number;
  /** Initial calibration window: the quietest level here seeds the noise floor. */
  calibrationMs: number;
}

export const DEFAULT_EXTRACTOR: ExtractorOptions = {
  presenceOnDb: 10,
  presenceOffDb: 5,
  presenceOnMs: 700,
  presenceOffMs: 2500,
  absoluteFloorDb: -62,
  onsetThresholdDb: 8,
  onsetRefractoryMs: 110,
  calibrationMs: 400,
};

const toDb = (p: number) => 10 * Math.log10(Math.max(p, 1e-12));
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (dt: number, tauMs: number) => 1 - Math.exp(-dt / tauMs);

/** Adaptive normalizer for one band: a fast-falling/slow-rising floor and a decaying peak. */
class BandTracker {
  floor = Infinity;
  peak = -Infinity;
  avg = NaN;
  value = 0;

  update(db: number, dt: number): { norm: number; rise: number } {
    if (!Number.isFinite(this.floor)) this.floor = db;
    if (db < this.floor) this.floor += (db - this.floor) * ease(dt, 60);
    else this.floor += (db - this.floor) * ease(dt, 20_000);
    if (db > this.peak) this.peak = db;
    else this.peak -= (3 * dt) / 1000; // 3 dB/s decay
    const range = Math.max(this.peak - this.floor, 18);
    const norm = clamp01((db - this.floor) / range);
    const rise = Number.isNaN(this.avg) ? 0 : Math.max(0, db - this.avg);
    this.avg = Number.isNaN(this.avg) ? db : this.avg + (db - this.avg) * ease(dt, 150);
    // Fast attack, slower release: lively but not jittery.
    this.value += (norm - this.value) * ease(dt, norm > this.value ? 30 : 220);
    return { norm, rise };
  }
}

export class AudioFeatureExtractor {
  private readonly opt: ExtractorOptions;
  private readonly bass = new BandTracker();
  private readonly mid = new BandTracker();
  private readonly high = new BandTracker();
  private readonly levelTracker = new BandTracker();
  private elapsed = 0;
  private noiseFloorDb = Infinity;
  private aboveFor = 0;
  private belowFor = 0;
  private active = false;
  private onsetEnv = 0;
  private sinceOnset = Infinity;

  constructor(options: Partial<ExtractorOptions> = {}) {
    this.opt = { ...DEFAULT_EXTRACTOR, ...options };
  }

  /**
   * Process one frame. `presence` is set only when the presence flag changes,
   * so the caller can forward it to the runtime as a coarse event.
   */
  push(frame: AudioFrame, dtMs: number): { features: AudioFeatures; presence?: boolean } {
    const dt = Math.max(1, dtMs);
    this.elapsed += dt;
    const o = this.opt;

    const rmsDb = 20 * Math.log10(Math.max(frame.rms, 1e-6));
    // Noise floor: quietest level during calibration, then a slow follower.
    if (this.elapsed <= o.calibrationMs) this.noiseFloorDb = Math.min(this.noiseFloorDb, rmsDb);
    else if (rmsDb < this.noiseFloorDb) this.noiseFloorDb += (rmsDb - this.noiseFloorDb) * ease(dt, 300);
    else this.noiseFloorDb += (rmsDb - this.noiseFloorDb) * ease(dt, 30_000);

    const b = this.bass.update(toDb(frame.bass), dt);
    const m = this.mid.update(toDb(frame.mid), dt);
    const h = this.high.update(toDb(frame.high), dt);
    this.levelTracker.update(rmsDb, dt);

    // Onsets: positive spectral flux across bands, weighted toward the low end.
    const flux = 1.2 * b.rise + 1.0 * m.rise + 0.6 * h.rise;
    this.sinceOnset += dt;
    let beat = false;
    const loudEnough = rmsDb > o.absoluteFloorDb;
    if (this.elapsed > o.calibrationMs && loudEnough && flux > o.onsetThresholdDb && this.sinceOnset >= o.onsetRefractoryMs) {
      beat = true;
      this.sinceOnset = 0;
      this.onsetEnv = 1;
    } else {
      this.onsetEnv *= Math.exp(-dt / 140);
    }

    // Presence with hysteresis (sustain to turn on, longer silence to turn off).
    let presence: boolean | undefined;
    if (this.elapsed > o.calibrationMs) {
      const snr = rmsDb - this.noiseFloorDb;
      const above = loudEnough && snr > o.presenceOnDb;
      const below = !loudEnough || snr < o.presenceOffDb;
      this.aboveFor = above ? this.aboveFor + dt : 0;
      this.belowFor = below ? this.belowFor + dt : 0;
      if (!this.active && this.aboveFor >= o.presenceOnMs) {
        this.active = true;
        presence = true;
      } else if (this.active && this.belowFor >= o.presenceOffMs) {
        this.active = false;
        presence = false;
      }
    }

    const features: AudioFeatures = {
      level: this.levelTracker.value,
      bass: this.bass.value,
      mid: this.mid.value,
      high: this.high.value,
      onset: this.onsetEnv,
      beat,
      active: this.active,
    };
    return presence === undefined ? { features } : { features, presence };
  }
}

/**
 * Helpers for hosts that expose an FFT in dBFS per bin (e.g. Web Audio's
 * AnalyserNode). Pure so they can be tested without audio hardware.
 */
export const BANDS = { bass: [40, 250], mid: [250, 2000], high: [2000, 8000] } as const;

export function bandPowers(binsDb: ArrayLike<number>, binHz: number): Pick<AudioFrame, 'bass' | 'mid' | 'high'> {
  const band = ([lo, hi]: readonly [number, number]) => {
    const from = Math.max(1, Math.floor(lo / binHz));
    const to = Math.min(binsDb.length - 1, Math.ceil(hi / binHz));
    let sum = 0;
    let n = 0;
    for (let i = from; i <= to; i++) {
      const db = binsDb[i]!;
      if (Number.isFinite(db)) sum += 10 ** (db / 10);
      n++;
    }
    return n ? sum / n : 0;
  };
  return { bass: band(BANDS.bass), mid: band(BANDS.mid), high: band(BANDS.high) };
}

export function rmsOf(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}
