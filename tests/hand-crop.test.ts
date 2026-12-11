import { describe, expect, it } from 'vitest';
import { cropInSource, fromCrop, HAND_CROP, handCrop, shapeFromCrop, type HandPoint } from '../src/spatial';

const ASPECT = 16 / 9;
/** A pose hand: wrist below, index fingertip area above (display coordinates). */
const hand = (x: number, y: number, reach = 0.06): HandPoint => ({
  id: 0,
  wrist: { x, y },
  tip: { x, y: y - reach },
  palm: { x, y: y - reach / 2 },
  confidence: 0.9,
});
const px = (r: { w: number; h: number }) => ({ w: r.w * 1280, h: r.h * 720 });

describe('hand crop (where the hand model looks)', () => {
  it('is square in pixels and holds the wrist and the fingertip with room to spare', () => {
    const h = hand(0.6, 0.6);
    const r = handCrop(h, ASPECT);
    expect(px(r).w).toBeCloseTo(px(r).h, 6);
    for (const p of [h.wrist, h.tip]) {
      expect(p.x).toBeGreaterThan(r.x + r.w * 0.15);
      expect(p.x).toBeLessThan(r.x + r.w * 0.85);
      expect(p.y).toBeGreaterThan(r.y + r.h * 0.15);
      expect(p.y).toBeLessThan(r.y + r.h * 0.85);
    }
  });

  it('grows with the hand, within limits', () => {
    expect(handCrop(hand(0.5, 0.5, 0.15), ASPECT).h).toBeGreaterThan(handCrop(hand(0.5, 0.5, 0.06), ASPECT).h);
    expect(handCrop(hand(0.5, 0.5, 0.001), ASPECT).h).toBeCloseTo(HAND_CROP.minSide, 6);
    expect(handCrop(hand(0.5, 0.7, 0.5), ASPECT).h).toBeCloseTo(HAND_CROP.maxSide, 6);
  });

  it('stays inside the frame at the edges (shifted, same size)', () => {
    for (const [x, y] of [[0.01, 0.98], [0.99, 0.1], [0.5, 0.05]] as const) {
      const r = handCrop(hand(x, y), ASPECT);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
      expect(r.h).toBeCloseTo(handCrop(hand(0.5, 0.5), ASPECT).h, 6);
    }
  });

  it('maps hand-model points back to where they are on screen, mirrored or not', () => {
    const r = handCrop(hand(0.3, 0.6), ASPECT);
    for (const mirrored of [false, true]) {
      const src = cropInSource(r, mirrored);
      // A point at (0.25, 0.75) of the unmirrored patch is at this camera position…
      const cam = { x: src.x + 0.25 * src.w, y: src.y + 0.75 * src.h };
      // …and on screen, the display is the camera flipped when mirrored.
      const screen = fromCrop({ x: 0.25, y: 0.75 }, r, mirrored);
      expect(screen.x).toBeCloseTo(mirrored ? 1 - cam.x : cam.x, 9);
      expect(screen.y).toBeCloseTo(cam.y, 9);
      // The crop's centre maps to the crop's centre on screen either way.
      const c = fromCrop({ x: 0.5, y: 0.5 }, r, mirrored);
      expect(c.x).toBeCloseTo(r.x + r.w / 2, 9);
      expect(c.y).toBeCloseTo(r.y + r.h / 2, 9);
    }
  });

  it('a shape keeps its openness when moved to the screen', () => {
    const r = handCrop(hand(0.5, 0.5), ASPECT);
    const s = shapeFromCrop({ wrist: { x: 0.5, y: 0.9 }, palm: { x: 0.5, y: 0.6 }, openness: 1.8, confidence: 0.9 }, r, true);
    expect(s.openness).toBe(1.8);
    expect(s.palm.y).toBeLessThan(s.wrist.y);
  });
});
