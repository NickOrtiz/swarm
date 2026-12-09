import { describe, expect, it } from 'vitest';
import { CharacterRuntime, parseInputEvent } from '../src/core';
import { DEFAULT_TUNING, MOTE, MoteBody } from '../src/characters/mote';
import { AudioFeatureExtractor } from '../src/perception/audio';
import { MoodTracker, classifyMood } from '../src/perception/music-mood';
import { SyntheticMusicSource, type SyntheticStyle } from '../src/perception/synthetic-audio';
import { World } from '../src/app/world';
import { run } from './helpers';

function listen(styles: Array<[SyntheticStyle, number]>) {
  const ex = new AudioFeatureExtractor();
  const mt = new MoodTracker();
  const changes: Array<[number, string]> = [];
  let t = 0;
  for (const [i, [style, ms]] of styles.entries()) {
    // A quiet lead-in first, so the extractor can calibrate the room's noise floor.
    const src = new SyntheticMusicSource({ style, leadInS: i === 0 ? 0.6 : 0 });
    for (let e = 0; e < ms; e += 16) {
      t += 16;
      const f = src.read(16)!;
      const { features } = ex.push(f, 16);
      const m = mt.push(f, features, 16);
      if (m) changes.push([t, m]);
    }
  }
  return { mt, changes };
}

describe('music mood (local heuristic)', () => {
  it('each synthetic style is recognised', () => {
    for (const style of ['groove', 'heavy', 'chill', 'upbeat', 'bright'] as SyntheticStyle[]) {
      expect(listen([[style, 14_000]]).mt.current, style).toBe(style);
    }
  });

  it('waits for enough music, then holds a mood before switching (no flicker)', () => {
    const { changes } = listen([
      ['chill', 12_000],
      ['heavy', 12_000],
    ]);
    expect(changes[0]![0]).toBeGreaterThanOrEqual(4000);
    expect(changes.map((c) => c[1])).toEqual(['chill', 'heavy']);
    expect(changes[1]![0] - 12_000).toBeGreaterThan(3000);
  });

  it('classifier edges', () => {
    expect(classifyMood(0.5, -12)).toBe('chill');
    expect(classifyMood(0.5, 8)).toBe('bright');
    expect(classifyMood(5, -12)).toBe('heavy');
    expect(classifyMood(4, -4)).toBe('upbeat');
    expect(classifyMood(3.5, -13)).toBe('groove');
  });

  it('runtime: mood changes the dance in place, only while dancing', () => {
    const runtime = new CharacterRuntime({ character: MOTE, seed: 1 });
    const seen: Array<string | undefined> = [];
    runtime.onTrace((e) => e.type === 'perform' && e.intent.kind === 'music' && seen.push(e.intent.variant));
    runtime.start();
    runtime.dispatch({ type: 'command.wake' });
    run(runtime, 3000);
    runtime.dispatch({ type: 'audio.mood', mood: 'heavy' }); // not dancing yet: stored only
    expect(seen).toEqual([]);
    runtime.dispatch({ type: 'audio.mode', mode: 'music' });
    runtime.dispatch({ type: 'audio.presence', active: true });
    runtime.dispatch({ type: 'audio.mood', mood: 'chill' });
    expect(seen).toEqual(['heavy', 'chill']);
    expect(runtime.snapshot().state).toBe('music');
    runtime.dispatch({ type: 'command.sleep' });
    expect(runtime.snapshot().musicMood).toBeNull();
    expect(() => parseInputEvent({ type: 'audio.mood', mood: 'sad' })).toThrow();
  });

  it('each dance style moves differently', () => {
    const motion = (variant: string) => {
      const b = new MoteBody(2, DEFAULT_TUNING);
      b.setViewport(1000, 700);
      b.perform({ requestId: variant, kind: 'music', intensity: 0.6, variant });
      const src = new SyntheticMusicSource({ style: variant as SyntheticStyle });
      const ex = new AudioFeatureExtractor();
      let tilt = 0;
      let lift = 0;
      for (let t = 0; t < 6000; t += 16) {
        b.setAudioFeatures(ex.push(src.read(16)!, 16).features);
        b.step(16);
        if (t > 2000) {
          tilt = Math.max(tilt, Math.abs(b.tilt));
          lift = Math.max(lift, -b.center.y);
        }
      }
      return { tilt, lift };
    };
    const heavy = motion('heavy');
    const chill = motion('chill');
    const upbeat = motion('upbeat');
    expect(heavy.tilt).toBeGreaterThan(chill.tilt); // headbang vs sway
    expect(upbeat.lift).toBeGreaterThan(chill.lift); // bouncing vs floating
  });

  it('world: synthetic band style → mood reported to the runtime', () => {
    const mem = new Map<string, string>();
    const w = new World({ seed: 1, tuning: DEFAULT_TUNING, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) } });
    w.dispatch({ type: 'command.wake' });
    for (let i = 0; i < 200; i++) w.tick(16);
    w.startSynthetic('upbeat');
    for (let i = 0; i < 900; i++) w.tick(16);
    expect(w.snapshot().musicMood).toBe('upbeat');
    expect(w.snapshot().current).toMatchObject({ kind: 'music', variant: 'upbeat' });
    w.stopAudio();
    expect(w.moodStatus.mood).toBeNull();
  });
});
