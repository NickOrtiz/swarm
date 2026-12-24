import type { SoundGrain, Utterance } from '../../communication/sound';
import type { SpeechStyle } from '../../communication/speech-out';

/**
 * Void's sounds: original synthesized grains. Arriving, a soft hush and a low
 * tone are drawn inward and settle into a warm open fifth; leaving, a gentle
 * rising release. Calm and round, unlike Iris's digital chirp.
 */
export function arrival(): Utterance {
  const grains: SoundGrain[] = [
    { atMs: 0, durMs: 700, hz: 2400, toHz: 500, gain: 0.07, pan: 0, wave: 'noise', q: 3 },
    { atMs: 0, durMs: 650, hz: 330, toHz: 147, gain: 0.16, pan: 0, wave: 'sine' },
    { atMs: 560, durMs: 700, hz: 147, gain: 0.14, pan: -0.15, wave: 'sine' },
    { atMs: 620, durMs: 640, hz: 220, gain: 0.1, pan: 0.15, wave: 'sine' },
  ];
  return { kind: 'guest-online', grains, durationMs: 1300, caption: '(a soft hush drawn inward, settling into a low warm tone)' };
}

export function release(): Utterance {
  return {
    kind: 'guest-offline',
    grains: [
      { atMs: 0, durMs: 260, hz: 220, toHz: 330, gain: 0.1, pan: 0, wave: 'sine' },
      { atMs: 180, durMs: 320, hz: 330, toHz: 495, gain: 0.07, pan: 0, wave: 'sine' },
    ],
    durationMs: 500,
    caption: '(a gentle rising tone as the ring lets go)',
  };
}

/**
 * Warm, composed, natural pace. Voice, accent and gender presentation are
 * configurable (director's choice); these are on-device voices only. A
 * different timbre from Iris's preferred voices, so the two are easy to tell apart.
 */
export const VOID_SPEECH: SpeechStyle = {
  lang: 'en',
  rate: 0.94,
  pitch: 1,
  preferredVoices: ['Moira', 'Serena', 'Karen', 'Tessa', 'Fiona', 'Ava', 'Allison', 'Microsoft Aria', 'Microsoft Zira'],
  natural: { voice: 'af_bella', speed: 0.95 }, // director's choice, 2026-12-23
};
