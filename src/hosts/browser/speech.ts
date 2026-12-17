import type { ListenerFeedback, OpenListener, OpenSpeech, SpeechCapture } from '../../perception/speech';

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
  /** Fired when the microphone is actually capturing (not just asked to start). */
  onaudiostart?: (() => void) | null;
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

/** Languages already confirmed as on-device, so a key press doesn't wait to ask again. */
const onDeviceLangs = new Set<string>();

export interface SpeechTiming {
  /** Keep listening this long after release: the last words are still being recognized. */
  tailMs?: number;
  /** After the tail, wait at most this long for the recognizer's final words. */
  finishMs?: number;
  /** Carry on if the browser never reports the microphone capturing within this time. */
  startMs?: number;
  /** Tries if the recognizer ends before it starts (e.g. the previous one hasn't let go yet). */
  attempts?: number;
}

/**
 * Push-to-talk capture. Resolves once the microphone is actually capturing, so "listening"
 * shows when you can start talking. Stopping keeps listening a moment, then waits for the
 * final words, so the end of what you said isn't cut off. Abort ends it at once and keeps
 * nothing.
 */
export function onDeviceSpeech(lang = navigator.language || 'en-US', timing: SpeechTiming = {}): OpenSpeech {
  const tailMs = timing.tailMs ?? 500;
  const finishMs = timing.finishMs ?? 2500;
  const startMs = timing.startMs ?? 1500;
  const attempts = timing.attempts ?? 3;
  return async () => {
    const C = ctor();
    if (!C) throw new Error('Speech recognition is not available.');
    if (!onDeviceLangs.has(lang)) {
      if ((await onDeviceSpeechStatus(lang)) !== 'available') throw new Error('On-device speech recognition is not available.');
      onDeviceLangs.add(lang);
    }
    let lastError = '';
    for (let i = 0; i < attempts; i++) {
      const capture = await startCapture(C, lang, { tailMs, finishMs, startMs }, (e) => (lastError = e));
      if (capture) return capture;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(lastError ? `Speech input could not start (${lastError}).` : 'Speech input could not start.');
  };
}

/** One recognizer: the capture once it is listening, or null if it ended before it started. */
function startCapture(
  C: SRConstructor,
  lang: string,
  t: { tailMs: number; finishMs: number; startMs: number },
  onError: (e: string) => void,
): Promise<SpeechCapture | null> {
  const rec = new C();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.processLocally = true;
  if (rec.processLocally !== true) return Promise.reject(new Error('This browser cannot keep speech on-device.'));

  let finalText = '';
  let interim = '';
  let ended = false;
  let aborted = false;
  const onEnd: (() => void)[] = [];
  const text = () => (aborted ? '' : (finalText + ' ' + interim).trim());
  rec.onresult = (e) => {
    interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]!;
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
  };
  rec.onerror = (e) => {
    if (e.error !== 'aborted' && e.error !== 'no-speech') onError(e.error);
  };
  rec.onend = () => {
    ended = true;
    onEnd.splice(0).forEach((f) => f());
  };

  const capture: SpeechCapture = {
    get interim() {
      return text();
    },
    stop: () =>
      new Promise<string>((resolve) => {
        let settled = false;
        let tail: ReturnType<typeof setTimeout> | undefined;
        let cap: ReturnType<typeof setTimeout> | undefined;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(tail);
          clearTimeout(cap);
          resolve(text());
        };
        if (ended) return done();
        onEnd.push(done);
        // Keep listening a moment after release, then ask for the final words.
        tail = setTimeout(() => {
          if (!ended && !aborted) rec.stop();
        }, t.tailMs);
        cap = setTimeout(done, t.tailMs + t.finishMs); // never hang
      }),
    abort: () => {
      aborted = true;
      rec.onresult = null;
      rec.abort();
      onEnd.splice(0).forEach((f) => f());
    },
  };

  return new Promise<SpeechCapture | null>((resolve) => {
    let settled = false;
    const ready = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      resolve(capture);
    };
    rec.onaudiostart = ready;
    // Some browsers never report it: carry on rather than leave the key dead.
    const fallback = setTimeout(ready, t.startMs);
    onEnd.push(() => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      resolve(null);
    });
    try {
      rec.start();
    } catch (e) {
      onError((e as Error).message);
      settled = true;
      clearTimeout(fallback);
      resolve(null);
    }
  });
}

/**
 * Listening for the name: continuous on-device recognition that hands over each finished
 * phrase. Browsers end a session after a silence, so it restarts itself until stopped. If it
 * keeps ending at once (permission revoked, device gone), it gives up and says why.
 */
export function onDeviceListener(lang = navigator.language || 'en-US'): OpenListener {
  return async (onPhrase, onEnd, feedback: ListenerFeedback = {}) => {
    const C = ctor();
    if (!C) throw new Error('Speech recognition is not available.');
    if (!onDeviceLangs.has(lang)) {
      if ((await onDeviceSpeechStatus(lang)) !== 'available') throw new Error('On-device speech recognition is not available.');
      onDeviceLangs.add(lang);
    }
    let stopped = false;
    let rec: SR | null = null;
    let lastError = '';
    const starts: number[] = [];
    const begin = () => {
      if (stopped) return;
      const now = Date.now();
      starts.push(now);
      while (starts.length && now - starts[0]! > 10_000) starts.shift();
      if (starts.length > 6) {
        stopped = true;
        onEnd(lastError ? `Listening stopped (${lastError}).` : 'Listening stopped: the recognizer kept ending.');
        return;
      }
      const r = new C();
      r.lang = lang;
      r.continuous = true;
      // Words in progress let Mote turn to its name at once (and feed live captions); phrases
      // are acted on only when final.
      r.interimResults = Boolean(feedback.interim);
      r.processLocally = true;
      if (r.processLocally !== true) {
        stopped = true;
        onEnd('This browser cannot keep speech on-device.');
        return;
      }
      r.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i]!;
          if (res.isFinal) onPhrase(res[0].transcript);
          else interim += res[0].transcript;
        }
        if (interim) feedback.interim?.(interim.trim());
      };
      r.onaudiostart = () => feedback.capturing?.(true);
      r.onerror = (e) => {
        lastError = e.error;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          stopped = true;
          onEnd('Microphone permission was declined.');
        }
      };
      r.onend = () => {
        feedback.capturing?.(false);
        if (!stopped) setTimeout(begin, 60); // back to listening almost at once: the gap is a deaf spot
      };
      rec = r;
      r.start();
    };
    begin();
    return {
      stop: () => {
        stopped = true;
        if (rec) {
          rec.onresult = null;
          rec.abort();
        }
        feedback.capturing?.(false);
      },
    };
  };
}
