import type { AudioFrame, AudioSource } from './audio';

/**
 * A deterministic synthetic "band" for the Laboratory and tests: kick on every
 * beat, snare on 2 and 4, hats on eighths and a swelling pad. It produces band
 * energies directly (no samples). Always labeled mock.
 */
export interface SyntheticOptions {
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
    this.opt = { bpm: 112, leadInS: 0.6, ...options };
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

/** Band energies at time t (seconds). Pure. */
export function synthFrame(t: number, o: SyntheticOptions): AudioFrame {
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
