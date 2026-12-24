/**
 * Character-neutral spoken output. A verbal character supplies a style; a host
 * adapter speaks with an on-device synthesized voice. Text is always shown
 * alongside: speech is an extra, never the only channel.
 */
export interface SpeechStyle {
  /** BCP-47 language prefix, e.g. "en". */
  lang: string;
  /** 0.5..2 (1 = normal). */
  rate: number;
  /** 0..2 (1 = normal). */
  pitch: number;
  /** Voice names to prefer, most fitting first (matched case-insensitively as a prefix). */
  preferredVoices: string[];
  /** The voice for a host with the natural voices (Kokoro names), and its speed (1 = normal). */
  natural?: { voice: string; speed: number };
}

export interface SpeakHooks {
  /** Each word as it is spoken, by character offset in the text (for mouth or light sync). */
  onWord?(charIndex: number): void;
  /** Nothing to hear yet, or a gap: the voice is still being made. The next word ends the wait. */
  onWait?(): void;
  /** Finished, cancelled or failed. */
  onEnd?(): void;
}

export interface SpeechOutput {
  /** False if no local voice is available; the caller then just shows the text. */
  speak(text: string, style: SpeechStyle, hooks?: SpeakHooks): boolean;
  stop(): void;
  /** These words come next: a host that needs time to make the voice can begin. */
  prepare?(text: string, style: SpeechStyle): void;
  /** Loudness 0..1 of what is heard right now, where the host can tell (null: go by the plan). */
  level?(): number | null;
  /** The voice that would be used for this style (for the Laboratory), or null. */
  voiceFor(style: SpeechStyle): string | null;
}

export const MAX_SPOKEN_CHARS = 700;
