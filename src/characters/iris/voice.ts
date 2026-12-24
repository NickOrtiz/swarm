import type { SoundGrain, Utterance } from '../../communication/sound';
import type { SpeechStyle } from '../../communication/speech-out';

/**
 * Iris's sounds: an original machine chirp as it comes online (a quick run of
 * digital blips over a rising filtered sweep) and a soft two-tone sign-off.
 * Speech itself uses the device's own synthesized voices (see SpeechStyle):
 * slower and a little lower than the default, calm rather than robotic.
 */

export function onlineChirp(): Utterance {
  const grains: SoundGrain[] = [];
  // Rising noise sweep: the "power on" hush.
  grains.push({ atMs: 0, durMs: 420, hz: 600, toHz: 3800, gain: 0.12, pan: 0, wave: 'noise', q: 6 });
  // Data blips: a fixed, original pattern (deterministic: the same every time).
  const steps = [1568, 1175, 1760, 1319, 2093, 1568, 2349];
  steps.forEach((hz, i) => grains.push({ atMs: 60 + i * 52, durMs: 34, hz, gain: 0.16, pan: (i % 2 ? 0.25 : -0.25), wave: 'square' }));
  // A settling low tone: the eye opens.
  grains.push({ atMs: 440, durMs: 260, hz: 220, toHz: 330, gain: 0.22, pan: 0, wave: 'sine' });
  return { kind: 'guest-online', grains, durationMs: 720, caption: '(a soft digital chirp as the red eye opens)' };
}

export function signOff(): Utterance {
  return {
    kind: 'guest-offline',
    grains: [
      { atMs: 0, durMs: 150, hz: 880, toHz: 660, gain: 0.14, pan: 0, wave: 'sine' },
      { atMs: 150, durMs: 220, hz: 660, toHz: 330, gain: 0.12, pan: 0, wave: 'sine' },
    ],
    durationMs: 400,
    caption: '(a two-tone sign-off as the eye closes)',
  };
}

/**
 * Preferred on-device voices, most fitting first: calm, clear, a little low.
 * Only voices the device synthesizes locally are ever used; if none of these
 * exist, the host picks any local voice for the language.
 */
export const IRIS_SPEECH: SpeechStyle = {
  lang: 'en',
  rate: 0.9,
  pitch: 0.8,
  preferredVoices: ['Daniel', 'Arthur', 'Aaron', 'Alex', 'Evan', 'Nathan', 'Tom', 'Microsoft Guy', 'Microsoft David', 'Fred'],
  natural: { voice: 'bm_george', speed: 0.92 }, // director's choice, 2026-12-23
};
