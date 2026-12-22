import { describe, expect, it } from 'vitest';
import { MOTE, MoteBody } from '../src/characters/mote';
import { NEUTRAL, performPose, type PerformanceContext, type Pose } from '../src/characters/mote/expressions/performances';
import type { ExpressionIntent } from '../src/core';

const GAGS = ['failed-jump', 'hide-peek', 'daydream', 'shadow-box'] as const;

const intent = (variant: string): ExpressionIntent =>
  ({ requestId: `g-${variant}`, kind: 'play', intensity: 0.6, variant, durationMs: 5000, reason: 'test' }) as ExpressionIntent;

const at = (variant: string, progress: number, variation = 0.3): Pose =>
  performPose({
    intent: intent(variant),
    elapsed: progress * 5,
    progress,
    focus: null,
    strayDir: { x: 1, y: 0 },
    variation,
    seed: 1,
    activity: 0.7,
    audio: null,
    beats: 0,
  } satisfies PerformanceContext);

const restful = (pose: Pose) => {
  expect(Math.abs(pose.ox)).toBeLessThan(0.05);
  expect(Math.abs(pose.oy)).toBeLessThan(0.05);
  expect(Math.abs(pose.sx - 1)).toBeLessThan(0.05);
  expect(Math.abs(pose.sy - 1)).toBeLessThan(0.05);
  expect(pose.split).toBeLessThan(0.01);
  expect(pose.sign).toBeLessThan(0.01);
};

describe('proposed gags (COMPANIONSHIP item 17)', () => {
  it('are rare habits with descriptions, and each starts and settles at rest', () => {
    for (const id of GAGS) {
      const habit = MOTE.ambientHabits.find((h) => h.id === id);
      expect(habit?.rare, id).toBe(true);
      expect(habit!.description!.length).toBeGreaterThan(20);
      restful(at(id, 0));
      restful(at(id, 1));
      // Something actually happens in the middle.
      const mid = Array.from({ length: 40 }, (_, i) => at(id, 0.2 + (i / 40) * 0.6));
      expect(mid.some((p) => JSON.stringify(p) !== JSON.stringify(NEUTRAL)), id).toBe(true);
    }
  });

  it('failed jump: crouch, then high, then a splat, in that order', () => {
    const series = Array.from({ length: 101 }, (_, i) => at('failed-jump', i / 100));
    const crouch = series.findIndex((p) => p.sy < 0.65);
    const peak = series.findIndex((p) => p.oy < -1.1);
    const splat = series.findIndex((p, i) => i > peak && p.sx > 1.6);
    expect(crouch).toBeGreaterThan(0);
    expect(peak).toBeGreaterThan(crouch);
    expect(splat).toBeGreaterThan(peak);
    expect(series.some((p) => p.smile > 0.5 && p.face === 'embarrassed')).toBe(true);
  });

  it('hide and peek: nearly out of sight, peeks back, then pops up grinning', () => {
    expect(at('hide-peek', 0.36).brightness).toBeLessThan(0.15);
    expect(at('hide-peek', 0.36).oy).toBeGreaterThan(1.4);
    expect(at('hide-peek', 0.6).brightness).toBeGreaterThan(0.5);
    const pop = at('hide-peek', 0.9);
    expect(pop.smile).toBeGreaterThan(0.5);
    expect(pop.face).toBe('goofy');
  });

  it('daydream: a shape forms and dissolves, chosen by the request (deterministic)', () => {
    const mid = at('daydream', 0.55);
    expect(mid.sign).toBeGreaterThan(0.9);
    expect(mid.signText).toMatch(/^#(cloud|heart|star|note|sun|lightbulb)$/);
    expect(at('daydream', 0.55, 0.3).signText).toBe(mid.signText);
    const shapes = new Set([0.05, 0.2, 0.4, 0.55, 0.7, 0.9].map((v) => at('daydream', 0.55, v).signText));
    expect(shapes.size).toBeGreaterThan(3);
    expect(at('daydream', 0.55).liveliness).toBeLessThan(0.6);
  });

  it('shadow boxing: splits in two, both halves jab, and they rejoin', () => {
    const series = Array.from({ length: 201 }, (_, i) => at('shadow-box', i / 200));
    expect(Math.max(...series.map((p) => p.split))).toBeCloseTo(1);
    expect(series.some((p) => p.jab > 0.9)).toBe(true);
    expect(series.some((p) => p.jab < -0.9)).toBe(true);
    expect(at('shadow-box', 0.9).split).toBe(0);
  });

  it('the body really divides into two clusters for shadow boxing, and comes back together', () => {
    const body = new MoteBody(4);
    body.setViewport(800, 800);
    body.perform({ ...intent('shadow-box'), durationMs: 5000 });
    const gapAt = () => {
      const c = body.center;
      const xs = body.particles.map((p) => p.x - c.x);
      // Few dots in a band around the middle, many on each side.
      const span = Math.max(...xs.map(Math.abs));
      const middle = xs.filter((x) => Math.abs(x) < span * 0.12).length / xs.length;
      const left = xs.filter((x) => x < -span * 0.3).length / xs.length;
      const right = xs.filter((x) => x > span * 0.3).length / xs.length;
      return { middle, left, right };
    };
    for (let t = 0; t < 1600; t += 16) body.step(16); // p ≈ 0.32: split, between jabs
    const split = gapAt();
    expect(split.left).toBeGreaterThan(0.3);
    expect(split.right).toBeGreaterThan(0.3);
    expect(split.middle).toBeLessThan(0.08);
    for (let t = 1600; t < 6500; t += 16) body.step(16);
    body.perform({ requestId: 'idle', kind: 'idle', intensity: 0.3 } as ExpressionIntent);
    for (let t = 0; t < 1500; t += 16) body.step(16);
    expect(gapAt().middle).toBeGreaterThan(0.1);
    for (const p of body.particles) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
});
