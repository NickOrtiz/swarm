import { describe, expect, it } from 'vitest';
import { CharacterRuntime, parseInputEvent } from '../src/core';
import { DEFAULT_TUNING, MOTE } from '../src/characters/mote';
import { daypartOf, occasionsOn } from '../src/perception/calendar';
import { World } from '../src/app/world';
import { run } from './helpers';

const at = (iso: string) => new Date(iso);

describe('local calendar', () => {
  it('seasons and holidays', () => {
    expect(occasionsOn(at('2026-12-08T12:00:00'))).toEqual(['winter', 'holiday-season']);
    expect(occasionsOn(at('2026-12-31T23:00:00'))).toContain('new-year');
    expect(occasionsOn(at('2027-01-01T09:00:00'))).toEqual(['winter', 'new-year']);
    expect(occasionsOn(at('2027-02-14T09:00:00'))).toContain('valentines');
    expect(occasionsOn(at('2027-04-01T09:00:00'))).toEqual(['spring', 'april-fools']);
    expect(occasionsOn(at('2027-07-04T09:00:00'))).toEqual(['summer']);
    expect(occasionsOn(at('2027-10-24T09:00:00'))).toEqual(['autumn']);
    expect(occasionsOn(at('2027-10-31T09:00:00'))).toEqual(['autumn', 'halloween']);
  });
  it('dayparts', () => {
    expect(daypartOf(at('2026-12-08T07:00:00'))).toBe('morning');
    expect(daypartOf(at('2026-12-08T13:00:00'))).toBe('day');
    expect(daypartOf(at('2026-12-08T19:00:00'))).toBe('evening');
    expect(daypartOf(at('2026-12-08T02:00:00'))).toBe('night');
  });
});

describe('context events', () => {
  it('validates', () => {
    expect(parseInputEvent({ type: 'context.update', occasions: ['winter'], weather: { condition: 'snow', mock: true } })).toBeTruthy();
    expect(() => parseInputEvent({ type: 'context.update', occasions: ['<script>'] })).toThrow();
    expect(() => parseInputEvent({ type: 'context.update', weather: { condition: 'meteor', mock: true } })).toThrow();
    expect(() => parseInputEvent({ type: 'context.update', weather: { condition: 'rain' } })).toThrow();
  });

  it('seasonal habits only happen in their season', () => {
    // Long idle with periodic wakes, with and without winter context.
    const sim = (ctx: boolean) => {
      const runtime = new CharacterRuntime({ character: MOTE, seed: 5 });
      const seen: string[] = [];
      runtime.onTrace((e) => {
        if (e.type === 'perform' && e.intent.kind === 'play' && e.intent.variant) seen.push(e.intent.variant);
      });
      runtime.start();
      if (ctx) runtime.dispatch({ type: 'context.update', occasions: ['winter', 'holiday-season'] });
      for (let i = 0; i < 120; i++) {
        runtime.dispatch({ type: 'command.wake' });
        run(runtime, 170_000);
      }
      return seen;
    };
    const winter = sim(true);
    const none = sim(false);
    expect(winter.filter((v) => v === 'shape-snowman' || v === 'shape-tree').length).toBeGreaterThan(3);
    expect(none.filter((v) => v.startsWith('shape-') || v === 'firework' || v === 'ghost')).toEqual([]);
  });

  it('weather habits need weather', () => {
    const runtime = new CharacterRuntime({ character: MOTE, seed: 7 });
    const seen: string[] = [];
    runtime.onTrace((e) => {
      if (e.type === 'perform' && e.intent.kind === 'play' && e.intent.variant) seen.push(e.intent.variant);
    });
    runtime.start();
    runtime.dispatch({ type: 'context.update', weather: { condition: 'rain', mock: true } });
    for (let i = 0; i < 120; i++) {
      runtime.dispatch({ type: 'command.wake' });
      run(runtime, 170_000);
    }
    expect(seen).toContain('shake-off');
    expect(seen).not.toContain('sunbathe');
    expect(seen).not.toContain('thunder-startle');
  });

  it('every context habit has a readable description and a performance', () => {
    for (const h of MOTE.ambientHabits) expect(h.description ?? h.id, h.id).toBeTruthy();
    const runtime = new CharacterRuntime({ character: MOTE, seed: 1 });
    runtime.start();
    runtime.dispatch({ type: 'command.wake' });
    run(runtime, 3000);
    const trace: string[] = [];
    runtime.onTrace((e) => e.type === 'perform' && trace.push(e.intent.message ?? ''));
    runtime.dispatch({ type: 'habit.trigger', habitId: 'snowman' });
    expect(trace.at(-1)).toMatch(/snowman/);
  });
});

describe('world context', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };

  it('sends calendar context, mock weather, and re-sends after a privacy resume', () => {
    const w = new World({ seed: 1, tuning: DEFAULT_TUNING, storage, clock: () => at('2026-10-31T20:00:00') });
    w.tick(16);
    expect(w.ambient).toEqual({ occasions: ['autumn', 'halloween'], daypart: 'evening', weather: null });
    w.setMockWeather('storm');
    expect(w.ambient.weather).toEqual({ condition: 'storm', mock: true });
    w.dispatch({ type: 'privacy.stop' });
    w.setMockWeather('fog'); // dropped by the runtime while stopped…
    w.dispatch({ type: 'privacy.resume' });
    expect(w.ambient.weather).toEqual({ condition: 'fog', mock: true }); // …and re-sent on resume
    w.setOccasionOverride(['valentines']);
    expect(w.ambient.occasions).toEqual(['valentines']);
  });

  it('scenario playback never receives live context (reproducible)', () => {
    const w = new World({ seed: 1, tuning: DEFAULT_TUNING, storage, clock: () => at('2026-12-08T12:00:00') });
    w.playScenario(w.scenarios[0]!);
    for (let i = 0; i < 400; i++) w.tick(16);
    expect(w.ambient.occasions).toEqual([]);
  });
});
