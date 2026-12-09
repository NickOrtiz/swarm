import { describe, expect, it } from 'vitest';
import { AudioFeatureExtractor, bandPowers, rmsOf, type AudioSource } from '../src/perception/audio';
import { SyntheticMusicSource, synthFrame } from '../src/perception/synthetic-audio';
import { CharacterRuntime, runHeadless } from '../src/core';
import { DEFAULT_TUNING, MOTE } from '../src/characters/mote';
import { World } from '../src/app/world';
import { SCENARIOS } from '../fixtures/scenarios';
import { drops, makeRuntime, transitions } from './helpers';

const FRAME = 16;

function runExtractor(source: SyntheticMusicSource, seconds: number) {
  const ex = new AudioFeatureExtractor();
  const presence: Array<{ t: number; active: boolean }> = [];
  const beats: number[] = [];
  let maxBass = 0;
  for (let t = 0; t < seconds * 1000; t += FRAME) {
    const frame = source.read(FRAME)!;
    const r = ex.push(frame, FRAME);
    if (r.presence !== undefined) presence.push({ t, active: r.presence });
    if (r.features.beat) beats.push(t);
    for (const k of ['level', 'bass', 'mid', 'high', 'onset'] as const) {
      expect(r.features[k]).toBeGreaterThanOrEqual(0);
      expect(r.features[k]).toBeLessThanOrEqual(1);
    }
    maxBass = Math.max(maxBass, r.features.bass);
  }
  return { presence, beats, maxBass };
}

describe('audio perception', () => {
  it('detects sustained music after a short hold, and silence after a longer one', () => {
    const src = new SyntheticMusicSource({ leadInS: 1, playForS: 8 });
    const { presence } = runExtractor(src, 14);
    expect(presence.map((p) => p.active)).toEqual([true, false]);
    const on = presence[0]!.t / 1000;
    const off = presence[1]!.t / 1000;
    expect(on).toBeGreaterThan(1.6); // ≥ 0.7 s of sustained sound after the music starts at 1 s
    expect(on).toBeLessThan(2.2);
    expect(off).toBeGreaterThan(9 + 2.4); // music stops at 9 s; 2.5 s of silence to fade
    expect(off).toBeLessThan(9 + 3.2);
  });

  it('finds onsets close to the beat and reacts to the bass', () => {
    const bpm = 112;
    const { beats, maxBass } = runExtractor(new SyntheticMusicSource({ bpm, leadInS: 0.5 }), 10.5);
    const expectedKicks = ((10.5 - 0.5 - 0.4) * bpm) / 60; // minus calibration
    expect(beats.length).toBeGreaterThan(expectedKicks * 0.8);
    expect(beats.length).toBeLessThan(expectedKicks * 2.6); // kicks plus some snares/hats
    expect(maxBass).toBeGreaterThan(0.6);
  });

  it('never reports presence or beats for a quiet room', () => {
    const { presence, beats } = runExtractor(new SyntheticMusicSource({ leadInS: 999 }), 20);
    expect(presence).toEqual([]);
    expect(beats).toEqual([]);
  });

  it('band and RMS helpers', () => {
    const binHz = 48000 / 2048;
    const bins = new Float32Array(1024).fill(-100);
    for (let i = 2; i < 10; i++) bins[i] = -20; // energy in the bass band only
    const p = bandPowers(bins, binHz);
    expect(p.bass).toBeGreaterThan(p.mid * 100);
    expect(rmsOf([1, -1, 1, -1])).toBe(1);
    expect(synthFrame(0, { bpm: 120, leadInS: 1 }).rms).toBeLessThan(1e-3);
  });
});

describe('music in the runtime', () => {
  it('signature scenario: dance, interrupt for attention, resume, fade on silence', () => {
    const s = SCENARIOS.find((x) => x.id === 'music-session')!;
    const trace = runHeadless(new CharacterRuntime({ character: MOTE, seed: s.seed }), s);
    expect(transitions(trace)).toEqual(['dormant', 'waking', 'idle', 'music', 'attentive', 'music', 'idle']);
    // The gag waited its turn: music outranks proactive jokes.
    expect(drops(trace).map((d) => d.reason)).toContain('suppressed while music');
  });

  it('presence without music mode does nothing; ambient pointer does not interrupt music', () => {
    const { runtime, trace } = makeRuntime();
    runtime.dispatch({ type: 'audio.presence', active: true });
    expect(runtime.snapshot().state).toBe('idle');
    expect(drops(trace).at(-1)!.reason).toBe('music mode off');
    runtime.dispatch({ type: 'audio.mode', mode: 'music' });
    runtime.dispatch({ type: 'audio.presence', active: true });
    expect(runtime.snapshot().state).toBe('music');
    for (let i = 0; i < 10; i++) runtime.dispatch({ type: 'pointer.move', x: 0.1 + i * 0.05, y: 0.5 });
    expect(runtime.snapshot().state).toBe('music');
    runtime.dispatch({ type: 'command.delight' });
    for (let t = 0; t < MOTE.timing.celebrateDurationMs + 50; t += 16) runtime.advance(16);
    expect(runtime.snapshot().state).toBe('music');
  });

  it('does not fall asleep while music plays; privacy stop and sleep clear music mode', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'audio.mode', mode: 'music' });
    runtime.dispatch({ type: 'audio.presence', active: true });
    for (let t = 0; t < MOTE.timing.sleepAfterMs * 2; t += 100) runtime.advance(100);
    expect(runtime.snapshot().state).toBe('music');
    runtime.dispatch({ type: 'privacy.stop' });
    expect(runtime.snapshot()).toMatchObject({ state: 'stopped', musicMode: false, soundActive: false });
    runtime.dispatch({ type: 'privacy.resume' });
    runtime.dispatch({ type: 'audio.presence', active: true });
    expect(runtime.snapshot().state).not.toBe('music');
  });
});

/** A fake microphone that records whether it was stopped. */
function fakeMic() {
  const src = new SyntheticMusicSource({ leadInS: 0.3 });
  let unplugged = false;
  const mic: AudioSource & { stopped: number; unplug(): void } = {
    kind: 'microphone',
    label: 'Fake mic',
    mock: false,
    stopped: 0,
    unplug: () => void (unplugged = true),
    get ended() {
      return unplugged || src.ended;
    },
    read: (dt) => src.read(dt),
    stop() {
      this.stopped++;
      src.stop();
    },
  };
  return mic;
}

function makeWorld(mic = fakeMic()) {
  const mem = new Map<string, string>();
  const world = new World({
    seed: 1,
    tuning: DEFAULT_TUNING,
    storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
    openMicrophone: async () => mic,
  });
  world.runtime.dispatch({ type: 'command.wake' });
  for (let i = 0; i < 200; i++) world.tick(16);
  return { world, mic };
}

describe('audio privacy in the composed world', () => {
  it('opening the mic turns on music mode, and sound makes Mote dance', async () => {
    const { world, mic } = makeWorld();
    await world.startMicrophone();
    expect(world.audioStatus.source).toBe('microphone');
    expect(world.snapshot().musicMode).toBe(true);
    for (let i = 0; i < 120; i++) world.tick(16);
    expect(world.snapshot().state).toBe('music');
    expect(mic.stopped).toBe(0);
  });

  it('privacy stop ends capture synchronously, within the same dispatch', async () => {
    const { world, mic } = makeWorld();
    await world.startMicrophone();
    world.dispatch({ type: 'privacy.stop' });
    expect(mic.stopped).toBe(1);
    expect(world.audioStatus.source).toBeNull();
    expect(world.snapshot().musicMode).toBe(false);
    await world.startMicrophone();
    expect(world.audioStatus.source).toBeNull();
    expect(world.audioStatus.error).toMatch(/privacy stop/);
  });

  it('sleep ends capture too (no hidden capture while asleep)', async () => {
    const { world, mic } = makeWorld();
    await world.startMicrophone();
    world.dispatch({ type: 'command.sleep' });
    expect(mic.stopped).toBe(1);
    expect(world.audioStatus.source).toBeNull();
  });

  it('a privacy stop pressed while the permission prompt is open wins', async () => {
    let release!: () => void;
    const mic = fakeMic();
    const mem = new Map<string, string>();
    const world = new World({
      seed: 1,
      tuning: DEFAULT_TUNING,
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      openMicrophone: () => new Promise((r) => (release = () => r(mic))),
    });
    world.runtime.dispatch({ type: 'command.wake' });
    const pending = world.startMicrophone();
    world.dispatch({ type: 'privacy.stop' });
    release();
    await pending;
    expect(mic.stopped).toBe(1);
    expect(world.audioStatus.source).toBeNull();
  });

  it('a declined permission is reported, not retried', async () => {
    const mem = new Map<string, string>();
    const world = new World({
      seed: 1,
      tuning: DEFAULT_TUNING,
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
      openMicrophone: () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })),
    });
    await world.startMicrophone();
    expect(world.audioStatus.error).toBe('Microphone permission was declined.');
    expect(world.snapshot().musicMode).toBe(false);
  });

  it('an unplugged input stops cleanly', async () => {
    const { world, mic } = makeWorld();
    await world.startMicrophone();
    mic.unplug();
    world.tick(16);
    expect(world.audioStatus.source).toBeNull();
    expect(world.audioStatus.error).toMatch(/ended/);
  });
});
