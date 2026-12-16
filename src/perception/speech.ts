/**
 * Push-to-talk speech capture contract. Capture runs only between an explicit
 * start (key/button held) and stop; hosts must keep audio on-device.
 */
export interface SpeechCapture {
  /** Latest interim transcript, for live feedback. */
  readonly interim: string;
  /** Stop listening and resolve with the final transcript ('' if nothing). */
  stop(): Promise<string>;
  /** Discard immediately (privacy stop, sleep, cancel). */
  abort(): void;
}

export type OpenSpeech = () => Promise<SpeechCapture>;

/**
 * Continuous on-device listening for the character's name (owner opt-in, with a visible
 * indicator). The host passes each finished phrase as text; audio never leaves the host
 * and nothing is kept. Phrases without the name are dropped by the caller unread.
 */
export interface PhraseListener {
  stop(): void;
}
/**
 * Optional live feedback for captions (owner opt-in, for testing): words as they are being
 * recognized, and whether the microphone is capturing right now (it isn't while the
 * recognizer restarts after a pause). The caller shows them briefly and keeps nothing.
 */
export interface ListenerFeedback {
  interim?(text: string): void;
  capturing?(on: boolean): void;
}
export type OpenListener = (onPhrase: (text: string) => void, onEnd: (reason: string) => void, feedback?: ListenerFeedback) => Promise<PhraseListener>;
