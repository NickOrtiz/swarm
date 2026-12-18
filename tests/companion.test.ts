import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, MoteBody, hitPlan, planBounds, planMote, type MotePlan } from '../src/characters/mote';
import { FULL_FPS, IDLE_FPS, REST_FPS, SETTLE_MS, pickFrameRate, type FrameRateInput } from '../src/app/frame-rate';
import type { ExpressionIntent } from '../src/core';

/** Companion view groundwork (COMPANIONSHIP.md item 55, step 1): hit test and frame rate. */
function plan(intent: Partial<ExpressionIntent> = { kind: 'idle', intensity: 0.3 }, frames = 200): MotePlan {
  const b = new MoteBody(1, { ...DEFAULT_TUNING });
  b.setViewport(260, 260);
  b.perform({ requestId: 'r', intensity: 0.5, ...intent } as ExpressionIntent);
  for (let i = 0; i < frames; i++) b.step(16);
  return planMote(b, 260, 260, undefined, { shadow: false });
}

describe('is this point on Mote?', () => {
  const p = plan();
  const b = planBounds(p, 0)!;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;

  it('hits the middle of the body, including the gaps between dots', () => {
    expect(hitPlan(p, cx, cy, 10)).toBe(true);
  });

  it('misses the empty corners of the view, so clicks there pass through', () => {
    expect(hitPlan(p, 2, 2, 10)).toBe(false);
    expect(hitPlan(p, 258, 2, 10)).toBe(false);
    expect(hitPlan(p, 2, 258, 10)).toBe(false);
  });

  it('every visible dot is a hit; just past the padding is not', () => {
    const d = p.dots.find((dot) => dot.alpha >= 0.5)!;
    expect(hitPlan(p, d.x, d.y, 0)).toBe(true);
    const far = { ...p, dots: [d] };
    expect(hitPlan(far, d.x + d.r + 10 + 0.5, d.y, 10)).toBe(false);
    expect(hitPlan(far, d.x + d.r + 9.5, d.y, 10)).toBe(true);
  });

  it('faint dots (fading in or out) do not count', () => {
    const d = { ...p.dots[0]!, alpha: 0.05 };
    expect(hitPlan({ ...p, dots: [d] }, d.x, d.y, 10)).toBe(false);
    expect(planBounds({ ...p, dots: [d] }, 10)).toBeNull();
  });

  it('bounds hold every visible dot, padded', () => {
    const padded = planBounds(p, 8)!;
    expect(padded.w).toBeCloseTo(b.w + 16);
    for (const d of p.dots.filter((dot) => dot.alpha >= 0.15)) {
      expect(d.x).toBeGreaterThanOrEqual(b.x);
      expect(d.x).toBeLessThanOrEqual(b.x + b.w);
    }
  });

  it('is deterministic for the same seed', () => {
    expect(hitPlan(plan(), cx, cy, 10)).toBe(hitPlan(plan(), cx, cy, 10));
  });
});

describe('frame rate for a long-running view', () => {
  const calm = (o: Partial<FrameRateInput>): FrameRateInput => ({ state: 'idle', sinceInputMs: 60_000, sinceStateMs: 60_000, reducedMotion: false, ...o });

  it('quiet breathing draws at the idle rate; sleep and privacy stop draw at the rest rate', () => {
    expect(pickFrameRate(calm({}))).toBe(IDLE_FPS);
    expect(pickFrameRate(calm({ state: 'focus' }))).toBe(IDLE_FPS);
    expect(pickFrameRate(calm({ state: 'dormant' }))).toBe(REST_FPS);
    expect(pickFrameRate(calm({ state: 'stopped' }))).toBe(REST_FPS);
  });

  it('anything active draws at full rate', () => {
    for (const state of ['curious', 'thinking', 'presenting', 'playing', 'music', 'game', 'touched', 'celebrating', 'waking'] as const) {
      expect(pickFrameRate(calm({ state }))).toBe(FULL_FPS);
    }
  });

  it('full rate for a moment after any input or state change, so reactions never look choppy', () => {
    expect(pickFrameRate(calm({ sinceInputMs: SETTLE_MS - 1 }))).toBe(FULL_FPS);
    expect(pickFrameRate(calm({ state: 'dormant', sinceStateMs: 100 }))).toBe(FULL_FPS);
    expect(pickFrameRate(calm({ sinceInputMs: SETTLE_MS }))).toBe(IDLE_FPS);
  });

  it('reduced motion rests lower while quiet', () => {
    expect(pickFrameRate(calm({ reducedMotion: true }))).toBe(REST_FPS);
  });
});
