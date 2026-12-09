import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterRuntime, runHeadless, type ExpressionIntent, type IntentSink } from '../src/core';
import { TextEmbodiment } from '../src/communication/text-embodiment';
import { DEFAULT_TUNING, MOTE, MoteBody } from '../src/characters/mote';
import { textDots } from '../src/characters/mote/embodiment/font';
import { SCENARIOS } from '../fixtures/scenarios';

const firstContact = SCENARIOS.find((s) => s.id === 'first-contact')!;

/** Wraps any sink and records exactly what the runtime sent it. */
function recording(inner: IntentSink) {
  const calls: Array<{ op: string; id: string; kind?: string }> = [];
  const sink: IntentSink = {
    perform: (i: ExpressionIntent) => {
      calls.push({ op: 'perform', id: i.requestId, kind: i.kind });
      inner.perform(i);
    },
    cancel: (id) => {
      calls.push({ op: 'cancel', id });
      inner.cancel(id);
    },
    setFocus: (f) => {
      calls.push({ op: 'focus', id: f ? `${f.x},${f.y}` : 'none' });
      inner.setFocus(f);
    },
  };
  return { sink, calls };
}

describe('extensibility: same semantic events, different embodiments', () => {
  it('Mote and the non-particle text double receive identical intents', () => {
    const body = new MoteBody(firstContact.seed);
    body.setViewport(1200, 800);
    const moteRun = new CharacterRuntime({ character: MOTE, seed: firstContact.seed });
    const moteRec = recording(body);
    moteRun.attach(moteRec.sink);
    runHeadless(moteRun, firstContact, { onStep: (dt) => body.step(dt) });

    const text = new TextEmbodiment('Mote');
    const textRun = new CharacterRuntime({ character: MOTE, seed: firstContact.seed });
    const textRec = recording(text);
    textRun.attach(textRec.sink);
    runHeadless(textRun, firstContact);

    expect(moteRec.calls.length).toBeGreaterThan(5);
    expect(textRec.calls).toEqual(moteRec.calls);
    // The double rendered every intent as readable text, including the mock label.
    expect(text.lines.some((l) => l.text.includes('REALLY?') && l.text.includes('[mock fixture]'))).toBe(true);
    expect(text.lines.map((l) => l.kind)).toEqual(
      expect.arrayContaining(['rest', 'wake', 'idle', 'notice', 'celebrate', 'play']),
    );
  });
});

describe('Mote particle body', () => {
  it('conserves particles with stable ids and finite state across every performance', () => {
    const body = new MoteBody(7);
    body.setViewport(1200, 800);
    const ids = body.particles.map((p) => p.id);
    const objects = [...body.particles];
    const runtime = new CharacterRuntime({ character: MOTE, seed: 7 });
    runtime.attach(body);
    runHeadless(runtime, firstContact, { onStep: (dt) => body.step(dt) });
    expect(body.particles.map((p) => p.id)).toEqual(ids);
    expect(body.particles.every((p, i) => p === objects[i])).toBe(true);
    for (const p of body.particles) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(Math.hypot(p.x, p.y)).toBeLessThan(12);
    }
  });

  it('is deterministic for a seed', () => {
    const a = new MoteBody(9);
    const b = new MoteBody(9);
    const intent: ExpressionIntent = { requestId: 'x', kind: 'wake', intensity: 1, durationMs: 2600 };
    a.perform(intent);
    b.perform(intent);
    for (let i = 0; i < 200; i++) {
      a.step(16);
      b.step(16);
    }
    expect(a.particles.map((p) => [p.x, p.y])).toEqual(b.particles.map((p) => [p.x, p.y]));
  });

  it('clamps long frame gaps (e.g. a backgrounded tab)', () => {
    const body = new MoteBody(1);
    body.step(60_000);
    expect(body.time).toBeLessThanOrEqual(0.1 + 1e-9);
  });

  it('forms readable sign text from existing particles', () => {
    const body = new MoteBody(3);
    body.setViewport(1200, 800);
    body.perform({ requestId: 'w', kind: 'warn', intensity: 1, caption: 'WAIT' });
    for (let i = 0; i < 180; i++) body.step(16);
    const dots = textDots('WAIT');
    // Every sign dot should have a particle close to it.
    const pitch = 0.13;
    const close = dots.filter((d) =>
      body.particles.some((p) => Math.hypot(p.x - d.x * pitch, p.y - (-0.35 + d.y * pitch)) < 0.06),
    );
    expect(close.length / dots.length).toBeGreaterThan(0.9);
    expect(body.particles.length).toBe(DEFAULT_TUNING.density);
  });

  it('shrinks a sign to fit a narrow surface', () => {
    const body = new MoteBody(3);
    body.setViewport(360, 640); // phone-width portrait: view is 360 / (360*0.11) ≈ 9.1 units wide
    body.perform({ requestId: 's', kind: 'play', intensity: 1, durationMs: 3000, caption: 'TRY THIS AGAIN', referenceId: 'really' });
    for (let i = 0; i < 100; i++) body.step(16); // ~1.6 s: sign fully formed
    const xs = body.particles.map((p) => p.x);
    const halfWidthUnits = 360 / (360 * 0.11) / 2;
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(halfWidthUnits);
  });

  it('reduced motion lowers peak speed during a celebration', () => {
    const peak = (reducedMotion: boolean) => {
      const body = new MoteBody(4, { ...DEFAULT_TUNING, reducedMotion });
      body.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
      for (let i = 0; i < 120; i++) body.step(16);
      body.perform({ requestId: 'c', kind: 'celebrate', intensity: 1, durationMs: 1700 });
      let max = 0;
      for (let i = 0; i < 110; i++) {
        body.step(16);
        max = Math.max(max, body.maxSpeed());
      }
      return max;
    };
    expect(peak(true)).toBeLessThan(peak(false) * 0.5);
  });

  it('rebuilds deterministically when density changes, and ignores calls after dispose', () => {
    const body = new MoteBody(2);
    body.setTuning({ ...DEFAULT_TUNING, density: 100 });
    expect(body.particles.map((p) => p.id)).toEqual([...Array(100).keys()]);
    body.dispose();
    expect(() => {
      body.perform({ requestId: 'z', kind: 'celebrate', intensity: 1 });
      body.step(16);
    }).not.toThrow();
  });
});

describe('offline operation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('runs every scenario without any network access', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network disabled in test')));
    vi.stubGlobal('fetch', fetchSpy);
    for (const s of SCENARIOS) {
      const body = new MoteBody(s.seed);
      const runtime = new CharacterRuntime({ character: MOTE, seed: s.seed });
      runtime.attach(body);
      runHeadless(runtime, s, { stepMs: 50, onStep: (dt) => body.step(dt) });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 30_000); // soak test: minutes of simulated time across every scenario
});

describe('Mote personality (idle liveliness)', () => {
  const idleRun = (activity: number, seconds: number) => {
    const body = new MoteBody(5, { ...DEFAULT_TUNING, activity });
    body.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
    const ys: number[] = [];
    const tilts: number[] = [];
    for (let i = 0; i < seconds * 60; i++) {
      body.step(16.67);
      ys.push(body.center.y);
      tilts.push(body.tilt);
    }
    const range = (a: number[]) => Math.max(...a) - Math.min(...a);
    return { body, yRange: range(ys), tiltRange: range(tilts) };
  };

  it('is visibly active at rest by default, and still when activity is 0', () => {
    const lively = idleRun(DEFAULT_TUNING.activity, 30);
    const still = idleRun(0, 20);
    expect(lively.yRange).toBeGreaterThan(0.25); // hops / bobbing
    expect(lively.tiltRange).toBeGreaterThan(0.3); // look-arounds, sways
    expect(still.yRange).toBeLessThan(0.05);
  });

  it('fidget schedule is deterministic, varied and more frequent with more activity', async () => {
    const { fidgetAt } = await import('../src/characters/mote/expressions/performances');
    const names = (activity: number) => {
      const seen: string[] = [];
      for (let t = 0; t < 120; t += 0.05) {
        const f = fidgetAt(t, 5, activity);
        if (f && seen.at(-1) !== f.fidget.name) seen.push(f.fidget.name);
      }
      return seen;
    };
    expect(names(0.7)).toEqual(names(0.7));
    expect(new Set(names(0.7)).size).toBeGreaterThanOrEqual(5);
    expect(names(1).length).toBeGreaterThan(names(0.3).length);
    expect(names(0)).toEqual([]);
  });

  it('never unwinds after a flip or spin (lean stays within ±π)', () => {
    const body = new MoteBody(8);
    for (let k = 0; k < 6; k++) {
      body.perform({ requestId: `c${k}`, kind: 'celebrate', intensity: 1, durationMs: 1700 });
      for (let i = 0; i < 110; i++) body.step(16);
      body.perform({ requestId: `i${k}`, kind: 'idle', intensity: 0.3 });
      for (let i = 0; i < 60; i++) body.step(16);
      expect(Math.abs(body.tilt)).toBeLessThan(Math.PI);
    }
  });

  it('sleeping Mote blows snore bubbles but otherwise stays compact', () => {
    const body = new MoteBody(2);
    body.perform({ requestId: 'z', kind: 'rest', intensity: 0.1, variant: 'sleep' });
    for (let i = 0; i < 60 * 8; i++) body.step(16.67);
    const ys = body.particles.map((p) => p.y).sort((a, b) => a - b);
    expect(ys[0]!).toBeLessThan(-0.2); // a bubble above the sleeping body
    expect(ys[Math.floor(ys.length / 2)]!).toBeGreaterThan(0.2); // the body itself is low and compact
  });
});

describe('spread control', () => {
  const meanNearest = (spread: number) => {
    const body = new MoteBody(6, { ...DEFAULT_TUNING, spread, activity: 0, energy: 0 });
    body.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
    for (let i = 0; i < 240; i++) body.step(16);
    const ps = body.particles;
    let sum = 0;
    for (const a of ps) {
      let best = Infinity;
      for (const b of ps) if (a !== b) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
      sum += best;
    }
    return sum / ps.length;
  };

  it('more spread puts dots further apart, live (no rebuild)', () => {
    expect(meanNearest(1)).toBeGreaterThan(meanNearest(0) * 1.3);
    const body = new MoteBody(6);
    const objects = [...body.particles];
    body.setTuning({ ...DEFAULT_TUNING, spread: 0.9 });
    expect(body.particles.every((p, i) => p === objects[i])).toBe(true);
  });
});
