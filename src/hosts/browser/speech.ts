import type { OpenSpeech, SpeechCapture } from '../../perception/speech';

/**
 * Push-to-talk via the Web Speech API, **on-device only**.
 *
 * Many browsers implement SpeechRecognition by streaming audio to a cloud
 * service. The brief rules out cloud transcription, so this adapter enables
 * speech only when the browser reports on-device recognition
 * (`processLocally`) for the language; otherwise speech stays unavailable and
 * typed prompts are the only input.
 */
type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

interface SRResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

interface SR {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: SRResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SRConstructor {
  new (): SR;
  available?: (opts: { langs: string[]; processLocally: boolean }) => Promise<Availability>;
  install?: (opts: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

function ctor(): SRConstructor | null {
  const w = window as unknown as { SpeechRecognition?: SRConstructor; webkitSpeechRecognition?: SRConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export async function onDeviceSpeechStatus(lang = navigator.language || 'en-US'): Promise<Availability | 'unsupported'> {
  const C = ctor();
  if (!C || typeof C.available !== 'function' || !('processLocally' in C.prototype)) return 'unsupported';
  try {
    return await C.available({ langs: [lang], processLocally: true });
  } catch {
    return 'unsupported';
  }
}

/** Download the on-device language pack (must be called from a user gesture). */
export async function installOnDeviceSpeech(lang = navigator.language || 'en-US'): Promise<boolean> {
  const C = ctor();
  if (!C?.install) return false;
  try {
    return await C.install({ langs: [lang], processLocally: true });
  } catch {
    return false;
  }
}

export function onDeviceSpeech(lang = navigator.language || 'en-US'): OpenSpeech {
  return async () => {
    const C = ctor();
    if (!C) throw new Error('Speech recognition is not available.');
    if ((await onDeviceSpeechStatus(lang)) !== 'available') throw new Error('On-device speech recognition is not available.');
    const rec = new C();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.processLocally = true;
    if (rec.processLocally !== true) throw new Error('This browser cannot keep speech on-device.');

    let finalText = '';
    let interim = '';
    let ended = false;
    let resolveEnd: (() => void) | null = null;
    rec.onresult = (e) => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
    };
    rec.onerror = () => undefined;
    rec.onend = () => {
      ended = true;
      resolveEnd?.();
    };
    rec.start();

    const capture: SpeechCapture = {
      get interim() {
        return (finalText + ' ' + interim).trim();
      },
      stop: () =>
        new Promise<string>((resolve) => {
          const done = () => resolve((finalText + ' ' + interim).trim());
          if (ended) return done();
          resolveEnd = done;
          rec.stop();
          setTimeout(done, 1500); // never hang the UI
        }),
      abort: () => {
        rec.onresult = null;
        rec.abort();
      },
    };
    return capture;
  };
}
