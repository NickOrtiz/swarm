import type { AudioFrame, AudioSource } from './audio';

/**
 * A deterministic synthetic "band" for the Laboratory and tests: kick on every
 * beat, snare on 2 and 4, hats on eighths and a swelling pad. It produces band
 * energies directly (no samples). Always labeled mock.
 */
export type SyntheticStyle = 'groove' | 'heavy' | 'chill' | 'upbeat' | 'bright';

export interface SyntheticOptions {
  /** Arrangement (mock): groove 112, heavy 150, chill 72, upbeat 128, bright 100 bpm. */
  style?: SyntheticStyle;
  bpm: number;
  /** Seconds of quiet room noise before the music starts. */
  leadInS: number;
  /** If set, the music stops after this many seconds (room noise continues). */
  playForS?: number;
}

export class SyntheticMusicSource implements AudioSource {
  readonly kind = 'synthetic' as const;
  readonly label = 'Synthetic band (mock)';
  readonly mock = true;
  ended = false;
  private t = 0;
  private readonly opt: SyntheticOptions;

  constructor(options: Partial<SyntheticOptions> = {}) {
    const style = options.style ?? 'groove';
    this.opt = { style, bpm: STYLE_BPM[style], leadInS: 0.6, ...options };
  }

  get style(): SyntheticStyle {
    return this.opt.style ?? 'groove';
  }

  read(dtMs: number): AudioFrame | null {
    if (this.ended) return null;
    this.t += dtMs / 1000;
    return synthFrame(this.t, this.opt);
  }

  stop(): void {
    this.ended = true;
  }
}

export const STYLE_BPM: Record<SyntheticStyle, number> = { groove: 112, heavy: 150, chill: 72, upbeat: 128, bright: 100 };

/** Band energies at time t (seconds). Pure. */
export function synthFrame(t: number, o: SyntheticOptions): AudioFrame {
  if (o.style && o.style !== 'groove') return styledFrame(t, o);
  // Quiet room: ~ -66 dBFS.
  const room = { bass: 2e-7, mid: 2e-7, high: 1e-7 };
  const playing = t >= o.leadInS && (o.playForS === undefined || t < o.leadInS + o.playForS);
  if (!playing) return { rms: 5e-4, ...room };

  const mt = t - o.leadInS;
  const beat = 60 / o.bpm;
  const pos = mt / beat;
  const sinceBeat = (pos % 1) * beat;
  const sinceEighth = ((pos * 2) % 1) * (beat / 2);
  const beatIndex = Math.floor(pos) % 4;
  const kick = Math.exp(-sinceBeat / 0.09);
  const snare = beatIndex === 1 || beatIndex === 3 ? Math.exp(-sinceBeat / 0.12) : 0;
  const hat = Math.exp(-sinceEighth / 0.03);
  const pad = 0.5 + 0.5 * Math.sin((2 * Math.PI * mt) / (beat * 8));

  const bass = room.bass + 2e-3 * kick + 1e-4 * pad;
  const mid = room.mid + 6e-4 * snare + 3e-4 * pad;
  const high = room.high + 2.5e-4 * snare + 1.2e-4 * hat;
  const rms = Math.sqrt(bass + mid + high) * 0.9;
  return { rms, bass, mid, high };
}

/** Other arrangements, each with a distinct tempo and spectral balance. Pure. */
function styledFrame(t: number, o: SyntheticOptions): AudioFrame {
  const room = { bass: 2e-7, mid: 2e-7, high: 1e-7 };
  const playing = t >= o.leadInS && (o.playForS === undefined || t < o.leadInS + o.playForS);
  if (!playing) return { rms: 5e-4, ...room };
  const mt = t - o.leadInS;
  const beat = 60 / o.bpm;
  const pos = mt / beat;
  const since = (div: number) => ((pos * div) % 1) * (beat / div);
  const beatIndex = Math.floor(pos) % 4;
  let bass = room.bass;
  let mid = room.mid;
  let high = room.high;
  switch (o.style) {
    case 'heavy': {
      // Double-time kick, palm-muted chugs on 16ths, crash wash: dense and bottom-heavy.
      const kick = Math.exp(-since(2) / 0.08);
      const chug = Math.exp(-since(4) / 0.05);
      bass += 3e-3 * kick + 1.2e-3 * chug;
      mid += 1.2e-3 * chug + 3e-4;
      high += 1e-4 * chug + 4e-5;
      break;
    }
    case 'chill': {
      // Soft kick on 1 and 3, a slowly breathing pad, no hats.
      const kick = beatIndex % 2 === 0 ? Math.exp(-since(1) / 0.15) : 0;
      const pad = 0.5 + 0.5 * Math.sin((2 * Math.PI * mt) / (beat * 8));
      bass += 3e-4 * kick + 2e-4 * pad;
      mid += 3e-4 * pad + 1e-4;
      high += 1.5e-5 * pad;
      break;
    }
    case 'upbeat': {
      // Four on the floor, claps on 2 and 4, bright 16th hats.
      const kick = Math.exp(-since(1) / 0.08);
      const clap = beatIndex === 1 || beatIndex === 3 ? Math.exp(-since(1) / 0.1) : 0;
      const hat = Math.exp(-since(4) / 0.025);
      bass += 2.2e-3 * kick;
      mid += 5e-4 * clap + 1e-4;
      high += 3e-4 * clap + 3e-4 * hat;
      break;
    }
    case 'bright': {
      // Twinkly high arpeggio on eighths over a light bass: treble-forward.
      const note = Math.exp(-since(2) / 0.12);
      const kick = beatIndex === 0 ? Math.exp(-since(1) / 0.1) : 0;
      bass += 2e-4 * kick + 2e-5;
      mid += 1.5e-4 * note + 4e-5;
      high += 8e-4 * note + 6e-5;
      break;
    }
  }
  const rms = Math.sqrt(bass + mid + high) * 0.9;
  return { rms, bass, mid, high };
}

/**
 * A synthetic guitar string for the tuner (mock): plucks one open string after
 * another, starting a little out of tune and drifting into tune, so the
 * Laboratory and tests can exercise the tuner without a microphone. It
 * produces a pitch directly (no samples).
 */
export class SyntheticStringSource implements AudioSource {
  readonly kind = 'synthetic' as const;
  readonly purpose = 'tuner' as const;
  readonly label = 'Synthetic guitar string (mock)';
  readonly mock = true;
  ended = false;
  private t = 0;
  /** Open strings, low to high (Hz), and how far out of tune each starts (cents). */
  private static readonly STRINGS: Array<[number, number]> = [
    [82.41, -30],
    [110.0, 22],
    [146.83, -12],
    [196.0, 18],
    [246.94, -25],
    [329.63, 9],
  ];

  read(dtMs: number): AudioFrame | null {
    if (this.ended) return null;
    this.t += dtMs / 1000;
    const per = 6;
    const k = Math.floor(this.t / per) % SyntheticStringSource.STRINGS.length;
    const u = (this.t % per) / per;
    const [hz, startCents] = SyntheticStringSource.STRINGS[k]!;
    // Tuning peg turned over the first 70% of each string, then held in tune.
    const cents = startCents * Math.max(0, 1 - u / 0.7);
    const ringing = u < 0.95;
    const level = ringing ? 0.2 * (1 - 0.5 * u) : 0.0005;
    return {
      rms: level,
      bass: level * level * 0.6,
      mid: level * level * 0.3,
      high: level * level * 0.1,
      pitch: ringing ? { hz: hz * 2 ** (cents / 1200), clarity: 0.95 } : null,
    };
  }

  stop(): void {
    this.ended = true;
  }
}
