import { boundUtterance, type Utterance } from '../../communication/sound';

/**
 * Schedules a character's sound grains on Web Audio. Off until enabled from a
 * user gesture; one utterance at a time; stop() silences immediately. Plays
 * only what boundUtterance allows. No files, no network, nothing recorded.
 *
 * rest() suspends the audio context while the character is away (dismissed, or
 * the page hidden): a running context streams silence to the system nonstop,
 * which on Linux kept the machine from idling (about 1.3 W on the 2015 MacBook,
 * docs/spikes/LINUX.md). enable() wakes it again.
 *
 * setDoze(ms) goes further where a host may restart audio without a gesture
 * (the desktop app): the context is also suspended that long after each sound
 * has finished, and the next sound wakes it. A context resumes where it left
 * off, so nothing scheduled is lost. Off by default: a browser tab may refuse
 * to resume without a click, and the character would fall silent.
 */
/** Band-pass filtering removes most of a buzz's energy; bring vowels back up to level. */
const FORMANT_MAKEUP = 3;

export class SoundPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private volume = 0.5;
  private endsAt = 0;
  private resting = false;
  private restTimer: ReturnType<typeof setTimeout> | null = null;
  private dozeMs: number | null = null;
  private dozeTimer: ReturnType<typeof setTimeout> | null = null;

  static supported(): boolean {
    return typeof window !== 'undefined' && 'AudioContext' in window;
  }

  get enabled(): boolean {
    return this.ctx !== null;
  }

  get playing(): boolean {
    return this.ctx !== null && this.ctx.currentTime < this.endsAt;
  }

  /** Whether the context is put away (rest()) until the next enable(). */
  get isResting(): boolean {
    return this.resting;
  }

  /** Call from a click/keypress (browsers require a gesture to start audio). Also wakes it from rest(). */
  async enable(): Promise<void> {
    this.resting = false;
    this.clearRest();
    if (!this.ctx) {
      const ctx = new AudioContext();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      const master = ctx.createGain();
      master.gain.value = this.volume;
      master.connect(comp).connect(ctx.destination);
      const noise = noiseBuffer(ctx);
      Object.assign(this, { ctx, master, noise });
    }
    await this.ctx!.resume();
    this.scheduleDoze();
  }

  /** Suspend the context this long after each sound has finished; the next sound wakes it. null: never. */
  setDoze(ms: number | null): void {
    this.dozeMs = ms;
    this.scheduleDoze();
  }

  private scheduleDoze(): void {
    if (this.dozeTimer !== null) clearTimeout(this.dozeTimer);
    this.dozeTimer = null;
    const ctx = this.ctx;
    if (this.dozeMs === null || !ctx || this.resting) return;
    const waitMs = Math.max(0, (this.endsAt - ctx.currentTime) * 1000) + this.dozeMs;
    this.dozeTimer = setTimeout(() => {
      this.dozeTimer = null;
      if (!this.resting && this.ctx === ctx && ctx.state === 'running' && !this.playing) void ctx.suspend();
    }, waitMs);
  }

  /**
   * Put the audio away: nothing new plays, and once the current sound has finished (at once with
   * `{ now: true }`) the context is suspended, so it stops streaming silence. enable() wakes it.
   */
  rest(options: { now?: boolean } = {}): void {
    this.resting = true;
    this.clearRest();
    const ctx = this.ctx;
    if (!ctx) return;
    if (options.now) this.stop();
    const remainingMs = options.now ? 0 : Math.max(0, (this.endsAt - ctx.currentTime) * 1000);
    this.restTimer = setTimeout(() => {
      this.restTimer = null;
      if (this.resting && this.ctx === ctx && ctx.state === 'running') void ctx.suspend();
    }, remainingMs);
  }

  private clearRest(): void {
    if (this.restTimer !== null) clearTimeout(this.restTimer);
    this.restTimer = null;
  }

  async disable(): Promise<void> {
    this.clearRest();
    if (this.dozeTimer !== null) clearTimeout(this.dozeTimer);
    this.dozeTimer = null;
    this.stop();
    const ctx = this.ctx;
    Object.assign(this, { ctx: null, master: null, noise: null });
    await ctx?.close();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
  }

  /** Silence now: drop the current utterance's bus (its nodes stop on schedule, unheard). */
  stop(): void {
    if (this.bus && this.ctx) {
      this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
      this.bus.gain.setValueAtTime(0, this.ctx.currentTime);
      this.bus.disconnect();
    }
    this.bus = null;
    this.endsAt = 0;
  }

  play(input: Utterance): boolean {
    const { ctx, master, noise } = this;
    if (!ctx || !master || !noise || this.resting) return false;
    this.stop();
    // Dozing between sounds: wake. Time stood still while suspended, so t0 below is still ahead of it.
    if (ctx.state === 'suspended') void ctx.resume();
    const u = boundUtterance(input);
    const bus = ctx.createGain();
    bus.connect(master);
    this.bus = bus;
    const t0 = ctx.currentTime + 0.03;
    schedule(ctx, bus, noise, u, t0);
    this.endsAt = t0 + u.durationMs / 1000 + 0.05;
    this.scheduleDoze();
    return true;
  }
}

/** Schedule every grain of a bounded utterance onto `bus`, starting at `t0` (seconds). */
function schedule(ctx: BaseAudioContext, bus: AudioNode, noise: AudioBuffer, u: Utterance, t0: number): void {
  for (const g of u.grains) {
    const start = t0 + g.atMs / 1000;
    const dur = g.durMs / 1000;
    const env = ctx.createGain();
    // Hann-like window: no clicks between grains.
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(g.gain, start + dur * 0.4);
    env.gain.linearRampToValueAtTime(0, start + dur);
    const pan = ctx.createStereoPanner();
    pan.pan.value = g.pan;
    env.connect(pan).connect(bus);
    // Vowel-like grains: the source runs through a small bank of formant filters.
    let input: AudioNode = env;
    if (g.formants?.length) {
      const bank = ctx.createGain();
      for (const f of g.formants) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f.hz;
        bp.Q.value = f.q;
        const fg = ctx.createGain();
        fg.gain.value = f.gain * FORMANT_MAKEUP;
        bank.connect(bp).connect(fg).connect(env);
      }
      input = bank;
    }
    let src: AudioScheduledSourceNode;
    if (g.wave === 'noise') {
      const n = ctx.createBufferSource();
      n.buffer = noise;
      if (g.formants?.length) n.connect(input);
      else {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = g.hz;
        bp.Q.value = g.q ?? 4;
        n.connect(bp).connect(env);
      }
      n.start(start, (g.atMs * 7.3) % 0.9);
      src = n;
    } else {
      const o = ctx.createOscillator();
      o.type = g.wave;
      o.frequency.setValueAtTime(g.hz, start);
      if (g.toHz !== undefined) o.frequency.exponentialRampToValueAtTime(g.toHz, start + dur);
      o.connect(input);
      o.start(start);
      src = o;
    }
    src.stop(start + dur + 0.01);
    src.onended = () => env.disconnect();
  }
}

/** Deterministic noise source (the same one every time). */
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  let seed = 1;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 16807) % 2147483647;
    d[i] = (seed / 2147483647) * 2 - 1;
  }
  return noise;
}

/**
 * Render an utterance offline, exactly as the player would schedule it (same
 * grains, filters, makeup and compressor), for listening checks. Mono.
 * Nothing is played, recorded or stored here; the caller decides what to do
 * with the samples.
 */
export async function renderUtterance(input: Utterance, sampleRate = 44100, volume = 0.5): Promise<AudioBuffer> {
  const u = boundUtterance(input);
  const ctx = new OfflineAudioContext(1, Math.ceil(sampleRate * (u.durationMs / 1000 + 0.15)), sampleRate);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 6;
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(comp).connect(ctx.destination);
  schedule(ctx, master, noiseBuffer(ctx), u, 0.03);
  return ctx.startRendering();
}
