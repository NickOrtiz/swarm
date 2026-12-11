import { describe, expect, it } from 'vitest';
import { parseInputEvent, type ExpressionIntent } from '../src/core';
import { DEFAULT_TUNING, MoteBody } from '../src/characters/mote';
import { voiceFor } from '../src/characters/mote/voice/channel';
import { describeIntent } from '../src/communication/text-embodiment';
import { CompanionController, type PersonPose } from '../src/spatial';
import { MOTE_SPATIAL } from '../src/characters/mote';
import { makeRuntime, run } from './helpers';

/**
 * Held inside a hand (director request, 2026-12-11): on the Stage a closed fist grasps Mote. The dots
 * pack in and go dark, a few strays wriggle out between the fingers, and opening the hand lets it
 * burst out and shake itself off.
 */
const grasp = (id = 'g'): ExpressionIntent => ({ requestId: id, kind: 'touch', intensity: 0.6, variant: 'grasp' });
const escaped: ExpressionIntent = { requestId: 'e', kind: 'touch', intensity: 0.6, variant: 'escaped', durationMs: 1600 };

function body(reducedMotion = false, seed = 4) {
  const b = new MoteBody(seed, { ...DEFAULT_TUNING, reducedMotion });
  b.setViewport(800, 800);
  b.perform({ requestId: 'awake', kind: 'idle', intensity: 0.3 }); // a new body starts asleep (compact)
  for (let i = 0; i < 120; i++) b.step(16);
  return b;
}
const visible = (b: MoteBody) => b.particles.filter((p) => p.vis > 0.5);
const meanDist = (b: MoteBody) => b.particles.reduce((s, p) => s + Math.hypot(p.x - b.center.x, p.y - b.center.y), 0) / b.particles.length;

describe('grasp in the runtime', () => {
  it('grasp starts a touch; opening the hand is an escape; a throw is still a throw', () => {
    const { runtime } = makeRuntime();
    runtime.dispatch({ type: 'touch.start', touch: 'grasp' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'grasp' });
    runtime.dispatch({ type: 'touch.end', touch: 'grasp' });
    expect(runtime.snapshot().current).toMatchObject({ kind: 'touch', variant: 'escaped' });
    run(runtime, 1700);
    expect(runtime.snapshot().state).toBe('idle');
    runtime.dispatch({ type: 'touch.start', touch: 'grasp' });
    runtime.dispatch({ type: 'touch.end', touch: 'grasp', fling: { vx: 1, vy: -1 } });
    expect(runtime.snapshot().current?.variant).toBe('flung');
  });

  it('validation accepts a grasp, and a fling on it', () => {
    expect(parseInputEvent({ type: 'touch.start', touch: 'grasp' })).toEqual({ type: 'touch.start', touch: 'grasp' });
    expect(parseInputEvent({ type: 'touch.end', touch: 'grasp', fling: { vx: 1, vy: 2 } })).toMatchObject({ touch: 'grasp', fling: { vx: 1, vy: 2 } });
    expect(() => parseInputEvent({ type: 'touch.end', touch: 'pet', fling: { vx: 1, vy: 2 } })).toThrow();
  });

  it('has a text alternative and a voice for both moments', () => {
    expect(describeIntent(grasp(), 'Mote')).toMatch(/hides inside/);
    expect(describeIntent(escaped, 'Mote')).toMatch(/bursts out/);
    expect(voiceFor(grasp())).not.toBeNull();
    expect(voiceFor(escaped)).not.toBeNull();
  });
});

describe("Mote's body in a hand", () => {
  it('packs in and goes dark, with only a few strays showing at a time', () => {
    const b = body();
    b.perform(grasp());
    let maxShown = 0;
    let anyShown = 0;
    for (let i = 0; i < 400; i++) {
      b.step(16);
      if (i > 60) {
        const n = visible(b).length;
        maxShown = Math.max(maxShown, n);
        if (n > 0) anyShown++;
      }
    }
    expect(maxShown).toBeLessThanOrEqual(3);
    expect(anyShown).toBeGreaterThan(50); // strays do get out
    const hidden = b.particles.filter((p) => p.vis < 0.1);
    expect(hidden.length).toBeGreaterThan(b.particles.length - 4);
    const packed = hidden.reduce((s, p) => s + Math.hypot(p.x - b.center.x, p.y - b.center.y), 0) / hidden.length;
    expect(packed).toBeLessThan(0.35);
  });

  it('swirls in rather than fading: early on most dots are still showing, closer in and turned', () => {
    const b = body();
    const rest = meanDist(b);
    const before = new Map(b.particles.map((p) => [p.id, Math.atan2(p.y - b.center.y, p.x - b.center.x)]));
    b.perform(grasp());
    for (let i = 0; i < 14; i++) b.step(16); // ~0.22 s
    expect(visible(b).length).toBeGreaterThan(b.particles.length * 0.8);
    expect(meanDist(b)).toBeLessThan(rest * 0.85);
    const turn = b.particles.reduce((s, p) => {
      let d = Math.atan2(p.y - b.center.y, p.x - b.center.x) - before.get(p.id)!;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      return s + d;
    }, 0) / b.particles.length;
    expect(Math.abs(turn)).toBeGreaterThan(0.25); // all one way, like water down a drain
    for (let i = 0; i < 60; i++) b.step(16); // ~1.2 s: gone into the hand
    expect(visible(b).length).toBeLessThanOrEqual(3);
  });

  it('a hand closing around it (cupped): it huddles smaller but stays visible, and recovers', () => {
    const b = body();
    const twin = body(); // never touched: idle breathing alone changes its size
    b.setCupped(0.8);
    for (let i = 0; i < 60; i++) {
      b.step(16);
      twin.step(16);
    }
    expect(meanDist(b)).toBeLessThan(meanDist(twin) * 0.8);
    expect(visible(b).length).toBe(b.particles.length);
    b.setCupped(0);
    for (let i = 0; i < 160; i++) {
      b.step(16);
      twin.step(16);
    }
    expect(Math.abs(meanDist(b) - meanDist(twin))).toBeLessThan(meanDist(twin) * 0.03);
    b.setCupped(Number.NaN); // bad input is ignored
    b.step(16);
    expect(b.particles.every((p) => Number.isFinite(p.x))).toBe(true);
  });

  it("the escapes vary: different dots slip out over time (it doesn't repeat itself)", () => {
    const b = body();
    b.perform(grasp());
    const seen = new Set<number>();
    for (let i = 0; i < 600; i++) {
      b.step(16);
      for (const p of visible(b)) seen.add(p.id);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('is deterministic for the same seed and grasp', () => {
    const run = () => {
      const b = body();
      b.perform(grasp('same'));
      const shown: number[][] = [];
      for (let i = 0; i < 300; i++) {
        b.step(16);
        if (i % 30 === 0) shown.push(visible(b).map((p) => p.id));
      }
      return shown;
    };
    expect(run()).toEqual(run());
  });

  it('opening the hand: it bursts out (past its usual size), every dot comes back, then it settles', () => {
    const b = body();
    const rest = meanDist(b);
    b.perform(grasp());
    for (let i = 0; i < 200; i++) b.step(16);
    const n = b.particles.length;
    b.perform(escaped);
    let peak = 0;
    for (let i = 0; i < 25; i++) {
      b.step(16);
      peak = Math.max(peak, meanDist(b));
    }
    expect(peak).toBeGreaterThan(rest * 1.15);
    for (let i = 0; i < 100; i++) b.step(16);
    expect(b.particles.length).toBe(n);
    expect(b.particles.every((p) => p.vis > 0.9 && Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(Math.abs(meanDist(b) - rest)).toBeLessThan(rest * 0.2);
  });

  it('carried around while hidden (moving fast) does not break the body', () => {
    const b = body();
    b.perform(grasp());
    for (let i = 0; i < 300; i++) {
      b.setTravel({ x: Math.sin(i / 10) * 1.5, y: Math.cos(i / 13) * 0.8, mode: 'held' });
      b.step(16);
    }
    b.setTravel(null);
    expect(b.particles.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it('reduced motion: one stray at a time and a gentle opening', () => {
    const b = body(true);
    b.perform(grasp());
    let maxShown = 0;
    for (let i = 0; i < 400; i++) {
      b.step(16);
      if (i > 60) maxShown = Math.max(maxShown, visible(b).length); // once the hand has closed
    }
    expect(maxShown).toBeLessThanOrEqual(1);
    const rest = meanDist(body(true));
    b.perform(escaped);
    let peak = 0;
    for (let i = 0; i < 30; i++) {
      b.step(16);
      peak = Math.max(peak, meanDist(b));
    }
    expect(peak).toBeLessThan(rest * 1.6);
  });
});

describe('carried inside a fist', () => {
  it('sits on the hand itself, not above it', () => {
    const person: PersonPose = { nose: { x: 0.4, y: 0.3 }, shoulderL: { x: 0.3, y: 0.5 }, shoulderR: { x: 0.5, y: 0.5 }, confidence: 0.9, hands: [] };
    const at = { x: 0.6, y: 0.55 };
    const settle = (inside: boolean) => {
      const c = new CompanionController(MOTE_SPATIAL);
      c.carry(at, inside);
      let p = c.update(16, { t: 0, person }, null);
      for (let t = 16; t < 3000; t += 16) p = c.update(16, { t, person }, null);
      return p;
    };
    const inside = settle(true);
    expect(Math.abs(inside.x - at.x)).toBeLessThan(0.01);
    expect(Math.abs(inside.y - at.y)).toBeLessThan(0.01);
    expect(settle(false).y).toBeLessThan(at.y - 0.02);
  });
});
