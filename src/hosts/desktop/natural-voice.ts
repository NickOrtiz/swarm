import { MAX_SPOKEN_CHARS, type SpeakHooks, type SpeechOutput, type SpeechStyle } from '../../communication/speech-out';
import type { Invoke } from './bridge';

/**
 * Natural voices in the desktop app: the shell's local speech model makes one sentence at a time
 * (desktop/src-tauri/src/voice.rs) and this plays them, making the next while one is heard. If it isn't
 * set up, is turned off, or fails, the system's voice says it instead.
 */
export interface Clip {
  rate: number;
  samples: Float32Array;
}
/** Where clips are heard. */
export interface ClipPlayer {
  /** Resolves when it has been heard, or was stopped. Rejects if sound can't start. */
  play(clip: Clip): Promise<void>;
  /** Seconds into the current clip, or null. */
  position(): number | null;
  close(): void;
}

/** A breath between sentences: the model's own silence is trimmed. */
const BREATH_MS = 260;
/** A sentence not made by then won't be. */
const MAKE_MS = 25_000;
/** Recent sentences are kept: Iris opens every report with the same words. */
const KEEP = 12;
const LEVEL_S = 0.03;
/** The shell lets the model go after two quiet minutes. */
const WARM_MS = 100_000;

/** Whole sentences with their place in the text. */
export function sentences(text: string): Array<{ text: string; at: number }> {
  return [...text.matchAll(/\S[\s\S]*?(?:[.!?…]+["”’')]*(?=\s|$)|$)/g)].map((m) => ({ text: m[0].trimEnd(), at: m.index }));
}

/** The shell's block: the sample rate (4 bytes), then 16-bit samples. */
export function readClip(raw: unknown): Clip {
  if (!(raw instanceof ArrayBuffer) || raw.byteLength < 6) throw new Error('no sound');
  const view = new DataView(raw);
  const samples = new Float32Array((raw.byteLength - 4) >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(4 + i * 2, true) / 32768;
  return { rate: view.getUint32(0, true), samples };
}

/** Loudness 0..1 around a moment in a clip: speech at its usual level reaches the top now and then. */
export function loudness(clip: Clip, seconds: number): number {
  const from = Math.max(0, Math.floor((seconds - LEVEL_S / 2) * clip.rate));
  const to = Math.min(clip.samples.length, from + Math.floor(LEVEL_S * clip.rate));
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) sum += clip.samples[i]! ** 2;
  return Math.min(1, Math.sqrt(sum / (to - from)) * 5);
}

export class NaturalSpeech implements SpeechOutput {
  private readonly clips = new Map<string, Promise<Clip>>();
  private warmedAt = -Infinity;
  private current: { player: ClipPlayer; clip: Clip | null } | null = null;

  constructor(
    private readonly invoke: Invoke,
    private readonly system: SpeechOutput,
    private readonly on: () => boolean,
    private readonly open: () => ClipPlayer,
  ) {}

  voiceFor(style: SpeechStyle): string | null {
    return this.on() && style.natural ? style.natural.voice : this.system.voiceFor(style);
  }

  prepare(text: string, style: SpeechStyle): void {
    if (!this.on() || !style.natural) return;
    for (const s of sentences(text.slice(0, MAX_SPOKEN_CHARS)).slice(0, 2)) void this.make(s.text, style.natural);
  }

  /** The owner is about to ask something: load the model now, so an answer read aloud starts sooner. */
  warm(style: SpeechStyle, now = Date.now()): void {
    if (!this.on() || !style.natural || now - this.warmedAt < WARM_MS) return;
    this.warmedAt = now;
    void this.invoke('voice_say', { text: 'Ready.', ...style.natural }).catch(() => undefined);
  }

  speak(text: string, style: SpeechStyle, hooks: SpeakHooks = {}): boolean {
    this.stop();
    const said = text.slice(0, MAX_SPOKEN_CHARS);
    if (!this.on() || !style.natural || !said.trim()) return this.system.speak(text, style, hooks);
    const run = { player: this.open(), clip: null };
    this.current = run;
    hooks.onWait?.();
    void this.say(run, said, style, style.natural, hooks);
    return true;
  }

  level(): number | null {
    const c = this.current;
    if (!c) return this.system.level?.() ?? null;
    const at = c.player.position();
    return c.clip && at !== null ? loudness(c.clip, at) : 0;
  }

  stop(): void {
    const c = this.current;
    this.current = null;
    c?.player.close();
    this.system.stop();
  }

  private async say(run: NonNullable<NaturalSpeech['current']>, text: string, style: SpeechStyle, voice: NonNullable<SpeechStyle['natural']>, hooks: SpeakHooks): Promise<void> {
    const parts = sentences(text);
    const stopped = () => this.current !== run;
    let i = 0;
    try {
      for (; i < parts.length; i++) {
        const part = parts[i]!;
        let made = false;
        const making = this.make(part.text, voice).then((c) => ((made = true), c));
        making.catch(() => undefined); // dealt with below, after the breath
        if (i > 0) {
          await new Promise((r) => setTimeout(r, BREATH_MS));
          if (stopped()) return;
          if (!made) hooks.onWait?.();
        }
        const clip = await making;
        if (stopped()) return;
        const next = parts[i + 1];
        if (next) void this.make(next.text, voice);
        run.clip = clip;
        const heard = run.player.play(clip);
        hooks.onWord?.(part.at);
        await heard;
        run.clip = null;
        if (stopped()) return;
      }
    } catch {
      if (stopped()) return;
      // The rest in the system's voice, from the sentence that failed.
      this.current = null;
      run.player.close();
      const at = parts[i]!.at;
      const rest = this.system.speak(text.slice(at), style, { ...hooks, onWord: (c) => hooks.onWord?.(at + c) });
      if (rest) hooks.onWord?.(at);
      else hooks.onEnd?.();
      return;
    }
    this.current = null;
    run.player.close();
    hooks.onEnd?.();
  }

  private make(text: string, { voice, speed }: NonNullable<SpeechStyle['natural']>): Promise<Clip> {
    const key = `${voice} ${speed} ${text}`;
    const kept = this.clips.get(key);
    if (kept) {
      this.clips.delete(key);
      this.clips.set(key, kept);
      return kept;
    }
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('too slow')), MAKE_MS)));
    const clip = Promise.race([this.invoke('voice_say', { text, voice, speed }).then(readClip), late]).finally(() => clearTimeout(timer));
    this.clips.set(key, clip);
    clip.catch(() => this.clips.delete(key)); // tried again next time
    if (this.clips.size > KEEP) this.clips.delete(this.clips.keys().next().value!);
    return clip;
  }
}

/** Web Audio, open only while a character speaks: an open context keeps the computer from idling. */
export function webAudioOut(volume: number): () => ClipPlayer {
  return () => {
    const ctx = new AudioContext();
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);
    let startedAt: number | null = null;
    let done: (() => void) | null = null;
    return {
      async play(clip) {
        if (ctx.state !== 'running') {
          // A web view may hold sound until the first click: don't wait for that.
          await Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(new Error('no sound yet')), 1500))]);
        }
        const buffer = ctx.createBuffer(1, clip.samples.length, clip.rate);
        buffer.getChannelData(0).set(clip.samples);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(out);
        await new Promise<void>((ok) => {
          done = ok;
          source.onended = () => ok();
          startedAt = ctx.currentTime;
          source.start();
        });
        startedAt = null;
      },
      position: () => (startedAt === null ? null : ctx.currentTime - startedAt),
      close: () => {
        done?.();
        if (ctx.state !== 'closed') void ctx.close();
      },
    };
  };
}
