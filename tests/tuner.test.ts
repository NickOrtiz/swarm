import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { voiceFor } from '../src/characters/mote/voice/channel';
import { describeIntent } from '../src/communication/text-embodiment';
import { respondTo } from '../src/cognition/scripted-responder';
import { parseInputEvent } from '../src/core';
import { describeReading, detectPitch, noteOf, TunerTracker } from '../src/perception/pitch';
import { SyntheticStringSource } from '../src/perception/synthetic-audio';
import type { AudioFrame, AudioSource } from '../src/perception/audio';
import { World } from '../src/app/world';
import { makeRuntime } from './helpers';

const SR = 48_000;
/** A plucked-string-like tone: fundamental plus decaying harmonics, optional noise (seeded). */
function tone(hz: number, n = 4096, harmonics = [1, 0.6, 0.4, 0.25], noise = 0, seed = 7): Float32Array {
  const out = new Float32Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    let v = 0;
    harmonics.forEach((a, k) => (v += a * Math.sin((2 * Math.PI * hz * (k + 1) * i) / SR)));
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = 0.2 * v + noise * ((s / 0x7fffffff) * 2 - 1);
  }
  return out;
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

describe('pitch detection (YIN)', () => {
  it.each([82.41, 110, 146.83, 196, 246.94, 329.63, 440, 987.77])('finds %f Hz within 2 cents', (hz) => {
    const p = detectPitch(tone(hz), SR);
    expect(p).not.toBeNull();
    expect(Math.abs(cents(p!.hz, hz))).toBeLessThan(2);
    expect(p!.clarity).toBeGreaterThan(0.85);
  });

  it('is not fooled by a strong second harmonic (no octave error on a low E)', () => {
    const p = detectPitch(tone(82.41, 4096, [0.5, 1, 0.5, 0.3]), SR);
    expect(Math.abs(cents(p!.hz, 82.41))).toBeLessThan(3);
  });

  it('copes with some noise, and returns null for silence and pure noise', () => {
    expect(Math.abs(cents(detectPitch(tone(110, 4096, [1, 0.5], 0.03), SR)!.hz, 110))).toBeLessThan(5);
    expect(detectPitch(new Float32Array(4096), SR)).toBeNull();
    expect(detectPitch(tone(110, 4096, [0], 0.3), SR)).toBeNull();
  });

  it('names notes and cents', () => {
    expect(noteOf(440)).toMatchObject({ name: 'A', octave: 4, cents: 0 });
    expect(noteOf(82.41)).toMatchObject({ name: 'E', octave: 2 });
    expect(noteOf(440 * 2 ** (-12 / 1200)).cents).toBe(-12);
    expect(noteOf(466.16)).toMatchObject({ name: 'A#', octave: 4 });
  });
});

describe('tuner tracker', () => {
  it('steadies readings, ignores a one-frame octave slip, and says "in tune" only after a hold', () => {
    const t = new TunerTracker();
    let r = t.push({ hz: 110 * 2 ** (-20 / 1200), clarity: 0.95 }, 16);
    expect(r).toMatchObject({ active: true, inTune: false, string: { label: 'A2' } });
    expect(describeReading(r)).toBe('A2 · 20 cents flat');
    for (let i = 0; i < 4; i++) r = t.push({ hz: 110.5, clarity: 0.95 }, 16);
    r = t.push({ hz: 221, clarity: 0.9 }, 16); // an octave slip resets the window…
    r = t.push({ hz: 110.5, clarity: 0.95 }, 16); // …and the next real reading starts it again
    expect(r.note?.name).toBe('A');
    for (let i = 0; i < 10; i++) r = t.push({ hz: 110, clarity: 0.95 }, 16);
    expect(r.inTune).toBe(false);
    for (let i = 0; i < 30; i++) r = t.push({ hz: 110, clarity: 0.95 }, 16);
    expect(r.inTune).toBe(true);
    expect(describeReading(r)).toBe('A2 · in tune');
  });

  it('holds the note briefly as it decays, then lets go; ignores unclear frames', () => {
    const t = new TunerTracker();
    t.push({ hz: 196, clarity: 0.95 }, 16);
    expect(t.push(null, 500).active).toBe(true);
    expect(t.push(null, 400).active).toBe(false);
    expect(t.push({ hz: 300, clarity: 0.4 }, 16).active).toBe(false);
  });
});

describe('tuner mode in the runtime', () => {
  it('audio.mode tuner validates, enters tuning, suppresses music, and leaves cleanly', () => {
    expect(parseInputEvent({ type: 'audio.mode', mode: 'tuner' })).toEqual({ type: 'audio.mode', mode: 'tuner' });
    expect(() => parseInputEvent({ type: 'audio.mode', mode: 'karaoke' })).toThrow();
    const rt = makeRuntime().runtime;
    rt.dispatch({ type: 'command.wake' });
    rt.advance(3000);
    rt.dispatch({ type: 'audio.mode', mode: 'tuner' });
    expect(rt.snapshot()).toMatchObject({ state: 'tuning', tunerMode: true, musicMode: false });
    expect(rt.snapshot().current?.kind).toBe('tune');
    rt.dispatch({ type: 'audio.presence', active: true });
    expect(rt.snapshot().state).toBe('tuning'); // a guitar doesn't make it dance
    rt.dispatch({ type: 'audio.mode', mode: 'off' });
    expect(rt.snapshot()).toMatchObject({ tunerMode: false });
    expect(rt.snapshot().state).not.toBe('tuning');
  });

  it('privacy stop ends the tuner', () => {
    const rt = makeRuntime().runtime;
    rt.dispatch({ type: 'command.wake' });
    rt.advance(3000);
    rt.dispatch({ type: 'audio.mode', mode: 'tuner' });
    rt.dispatch({ type: 'privacy.stop' });
    expect(rt.snapshot().tunerMode).toBe(false);
  });

  it('the tune intent is silent, described in text, and shows the note with a needle', () => {
    const intent = { requestId: 'x', kind: 'tune' as const, intensity: 0.5, reason: 'tuner on' };
    expect(voiceFor(intent)).toBeNull();
    expect(describeIntent(intent, 'Mote')).toMatch(/flat.*sharp/);
    const body = new MoteBody(3, DEFAULT_TUNING);
    body.perform(intent);
    body.setTuner({ label: 'A#', cents: -30, inTune: false });
    for (let i = 0; i < 90; i++) body.step(16);
    const needle = body.needleParticle;
    expect(needle).toBeGreaterThanOrEqual(0);
    expect(body.particles[needle]!.x).toBeLessThan(0); // flat: the needle leans left
    body.setTuner({ label: 'A', cents: 25, inTune: false });
    for (let i = 0; i < 90; i++) body.step(16);
    expect(body.particles[needle]!.x).toBeGreaterThan(0);
  });

  it('“tune my guitar” points to the tuner button (the mic is never opened by text)', () => {
    const r = respondTo('can you help me tune my guitar');
    expect(r.result.message).toMatch(/Tuner/);
    expect(r.action).toBeUndefined();
  });
});

describe('tuner in the World', () => {
  const make = (mic?: AudioSource) => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    const w = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage, ...(mic ? { openMicrophone: async () => mic } : {}) });
    w.setViewport(1200, 800);
    w.dispatch({ type: 'command.wake' });
    const tick = (ms: number) => {
      for (let t = 0; t < ms; t += 16) w.tick(16);
    };
    tick(3000);
    return { w, tick };
  };

  it('the synthetic string drifts into tune: flat/sharp readings, then "in tune"', () => {
    const { w, tick } = make();
    w.startSyntheticTuner();
    expect(w.snapshot().state).toBe('tuning');
    tick(500);
    const early = w.tunerStatus!;
    expect(early.note).toMatchObject({ name: 'E', octave: 2 });
    expect(early.note!.cents).toBeLessThan(-15);
    expect(early.inTune).toBe(false);
    tick(4500);
    expect(w.tunerStatus!.inTune).toBe(true);
    tick(1500);
    expect(w.tunerStatus!.note).toMatchObject({ name: 'A', octave: 2 });
    w.stopAudio();
    expect(w.tunerStatus).toBeNull();
    expect(w.snapshot().tunerMode).toBe(false);
  });

  it('opens the microphone for the tuner only on request, and Esc-style privacy stop closes it', async () => {
    let stopped = false;
    let n = 0;
    const mic: AudioSource = {
      kind: 'microphone',
      purpose: 'tuner',
      label: 'Fake mic',
      mock: false,
      ended: false,
      read: (): AudioFrame => ({ rms: 0.1, bass: 0.01, mid: 0.005, high: 0.001, pitch: n++ >= 0 ? { hz: 196, clarity: 0.95 } : null }),
      stop: () => (stopped = true),
    };
    const { w, tick } = make(mic);
    expect(w.tunerStatus).toBeNull();
    await w.startTuner();
    tick(1000);
    expect(w.tunerStatus).toMatchObject({ active: true, inTune: true, string: { label: 'G3' } });
    w.dispatch({ type: 'privacy.stop' });
    tick(100);
    expect(stopped).toBe(true);
    expect(w.tunerStatus).toBeNull();
  });
});
