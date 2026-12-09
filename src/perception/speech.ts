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
