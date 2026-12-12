import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, LENS_EINSTEIN, MoteBody, planMote, type MoteTuning } from '../src/characters/mote';
import { BLACK_HOLE } from '../src/characters/void';
import type { ExpressionIntent } from '../src/core';

/** The frame plan is what both renderers (Canvas 2D, WebGL2) draw; it is headless and deterministic. */
function body(tuning: Partial<MoteTuning> = {}, intent: Partial<ExpressionIntent> = { kind: 'idle', intensity: 0.3 }, frames = 200) {
  const b = new MoteBody(1, { ...DEFAULT_TUNING, ...tuning });
  b.setViewport(800, 800);
  b.perform({ requestId: 'r', intensity: 0.5, ...intent } as ExpressionIntent);
  for (let i = 0; i < frames; i++) b.step(16);
  return b;
}

describe('Mote frame plan (shared by Canvas 2D and WebGL2)', () => {
  it('is deterministic for the same seed and steps', () => {
    expect(planMote(body(), 800, 800)).toEqual(planMote(body(), 800, 800));
  });

  it('plans every visible dot, with glow only when glow is on', () => {
    const on = planMote(body(), 800, 800);
    expect(on.dots.length).toBeGreaterThan(DEFAULT_TUNING.density * 0.8);
    expect(on.dots.every((d) => d.glowAlpha > 0 && d.glowR > d.r)).toBe(true);
    const off = planMote(body({ glow: 0 }), 800, 800);
    expect(off.dots.every((d) => d.glowAlpha === 0)).toBe(true);
  });

  it('no links when links = 0; no floor shadow when composited in mid-air', () => {
    expect(planMote(body({ links: 0 }), 800, 800).links.buckets).toEqual([]);
    expect(planMote(body(), 800, 800).shadow).not.toBeNull();
    expect(planMote(body(), 800, 800, undefined, { shadow: false }).shadow).toBeNull();
  });

  it('the result dot keeps its signature (halo, ripple, sparks), and the ripple stops with reduced motion', () => {
    const r = planMote(body({}, { kind: 'discover', intensity: 0.9 }, 90), 800, 800).result;
    expect(r?.halo && r.ring && r.sparks.length).toBeTruthy();
    const calm = planMote(body({ reducedMotion: true }, { kind: 'discover', intensity: 0.9 }, 90), 800, 800).result;
    expect(calm?.halo).toBeTruthy();
    expect(calm?.ring).toBeNull();
  });

  it("Void's light leaves its centre unlit", () => {
    const b = new MoteBody(3, DEFAULT_TUNING);
    b.setViewport(800, 800);
    b.setFormation(BLACK_HOLE);
    b.perform({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'void', speaker: 'Void' } as ExpressionIntent);
    for (let i = 0; i < 180; i++) b.step(16);
    expect(planMote(b, 800, 800).aura?.hole).toBeGreaterThan(0.05);
  });

  it("Void bends the light behind it; Mote doesn't", () => {
    expect(planMote(body({}, { kind: 'idle', intensity: 0.3 }, 60), 800, 800).lens).toBeNull();
    const b = new MoteBody(3, DEFAULT_TUNING);
    b.setViewport(800, 800);
    b.setFormation(BLACK_HOLE);
    b.perform({ requestId: 'g', kind: 'guest', intensity: 0.6, variant: 'void', speaker: 'Void' } as ExpressionIntent);
    for (let i = 0; i < 180; i++) b.step(16);
    const plan = planMote(b, 800, 800);
    const lens = plan.lens!;
    expect(lens).toBeTruthy();
    expect(lens.amount).toBeGreaterThan(0.5);
    expect(lens.einstein).toBeCloseTo(lens.shadow * LENS_EINSTEIN, 6);
    // Centred on the unlit centre of the light.
    expect(lens.x).toBeCloseTo(plan.aura!.x, 6);
    expect(lens.shadow).toBeCloseTo(plan.aura!.r * plan.aura!.hole, 3);
  });
});
