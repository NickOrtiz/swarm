import { MAX_SPOKEN_CHARS, type SpeakHooks, type SpeechOutput, type SpeechStyle } from '../../communication/speech-out';

/**
 * Speech output through the browser's speechSynthesis, restricted to voices
 * the device synthesizes itself (`localService`). Some browsers offer
 * cloud voices that send the text to a server; those are never used.
 */
export class BrowserSpeech implements SpeechOutput {
  private readonly synth: SpeechSynthesis | null = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private current: SpeechSynthesisUtterance | null = null;

  constructor() {
    // Voices load asynchronously in some browsers; touching the list starts that.
    this.synth?.getVoices();
  }

  private pick(style: SpeechStyle): SpeechSynthesisVoice | null {
    if (!this.synth) return null;
    const local = this.synth.getVoices().filter((v) => v.localService && v.lang.toLowerCase().startsWith(style.lang.toLowerCase()));
    for (const name of style.preferredVoices) {
      const v = local.find((x) => x.name.toLowerCase().startsWith(name.toLowerCase()));
      if (v) return v;
    }
    return local.find((v) => v.default) ?? local[0] ?? null;
  }

  voiceFor(style: SpeechStyle): string | null {
    return this.pick(style)?.name ?? null;
  }

  speak(text: string, style: SpeechStyle, hooks: SpeakHooks = {}): boolean {
    const voice = this.pick(style);
    if (!this.synth || !voice) return false;
    this.stop();
    const u = new SpeechSynthesisUtterance(text.slice(0, MAX_SPOKEN_CHARS));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = Math.min(2, Math.max(0.5, style.rate));
    u.pitch = Math.min(2, Math.max(0, style.pitch));
    u.onboundary = (e) => {
      if (e.name === 'word') hooks.onWord?.(e.charIndex);
    };
    const done = () => {
      if (this.current !== u) return;
      this.current = null;
      hooks.onEnd?.();
    };
    u.onend = done;
    u.onerror = done;
    this.current = u;
    this.synth.speak(u);
    return true;
  }

  stop(): void {
    const u = this.current;
    this.current = null;
    if (u) this.synth?.cancel();
  }
}
