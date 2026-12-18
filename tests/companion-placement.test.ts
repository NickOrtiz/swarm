import { describe, expect, it } from 'vitest';
import { MoteBody } from '../src/characters/mote/embodiment/body';
import { DEFAULT_TUNING } from '../src/characters/mote/tuning';

const W = 1440;
const H = 260;
const HOME = 0.92;

function atHome(): MoteBody {
  const b = new MoteBody(1, DEFAULT_TUNING);
  b.setViewport(W, H);
  b.perform({ requestId: 'i', kind: 'idle', intensity: 0.3 });
  b.setRest({ x: HOME, y: 0.5 });
  for (let i = 0; i < 240; i++) b.step(16);
  return b;
}

/** The visible dots' horizontal extent (px) once a question mark has formed. */
function signExtent(b: MoteBody): { left: number; right: number } {
  b.perform({ requestId: 's', kind: 'present', intensity: 0.7, durationMs: 4000, symbol: 'question' } as never);
  for (let i = 0; i < 150; i++) b.step(16);
  // World units per surface width, from the centre (world x = (surface x − 0.5) × width).
  const worldW = b.center.x / (b.surfaceCenter.x - 0.5);
  const xs = b.particles.filter((p) => p.vis > 0.8).map((p) => (p.x / worldW + 0.5) * W);
  return { left: Math.min(...xs), right: Math.max(...xs) };
}

describe('companion placement (desktop app)', () => {
  it('forms words and symbols under Mote at the top right, not in the middle of the screen', () => {
    const middle = signExtent(atHome());
    expect((middle.left + middle.right) / 2).toBeCloseTo(W / 2, -2);

    const b = atHome();
    b.setSignPlacement('rest-right');
    const right = signExtent(b);
    expect(right.left).toBeGreaterThan(W * 0.75);
    // Right-aligned near Mote's right edge, and still on screen.
    expect(right.right).toBeLessThanOrEqual(W);
    expect(right.right).toBeGreaterThan(HOME * W);
  });

  it('keeps a sign on screen when Mote rests at the very edge', () => {
    const b = atHome();
    b.setSignPlacement('rest-right');
    b.setRest({ x: 0.99, y: 0.5 });
    const e = signExtent(b);
    expect(e.right).toBeLessThanOrEqual(W);
    expect(e.left).toBeGreaterThanOrEqual(0);
  });

  it('arrives from where it is placed: the top-right corner, then home', () => {
    const b = atHome();
    b.setRest({ x: 0.5, y: 0.5 });
    b.placeAt({ x: 1.04, y: -0.3 });
    const start = b.surfaceCenter;
    expect(start.x).toBeGreaterThan(1);
    expect(start.y).toBeLessThan(0);
    const xs: number[] = [];
    for (let i = 0; i < 180; i++) {
      b.step(16);
      xs.push(b.surfaceCenter.x);
    }
    // It travels in (never jumps), and settles home.
    expect(Math.max(...xs.slice(0, 3))).toBeGreaterThan(0.9);
    expect(Math.abs(b.surfaceCenter.x - 0.5)).toBeLessThan(0.03);
    expect(Math.abs(b.surfaceCenter.y - 0.5)).toBeLessThan(0.05);
    expect(b.particles.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it('ignores a placement that is not a number', () => {
    const b = atHome();
    const before = b.surfaceCenter;
    b.placeAt({ x: Number.NaN, y: 0 });
    expect(b.surfaceCenter).toEqual(before);
  });
});
