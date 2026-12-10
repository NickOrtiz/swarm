import type { FaceSymbol } from '../../../core';
import type { Point } from './font';

/**
 * Mote's faces: a few of its own dots gather into features on the front of
 * the body while the rest of the body stays itself, then dissolve back.
 * Body units, centred on the body, y down. Original dot drawings, built from
 * simple strokes, not emoji artwork.
 *
 * Faces are expressions, not claims of feeling. "Angry" is a comic huff
 * (Mote's aggression stays at 5), and "cringe" is a sympathetic wince, never
 * mockery of a person.
 */

function line(x0: number, y0: number, x1: number, y1: number, n: number): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const k = n === 1 ? 0.5 : i / (n - 1);
    return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k };
  });
}

/** A mouth: n dots across [-w, w], dipping by `bend` in the middle (positive = smile, negative = frown). */
function mouth(w: number, y: number, bend: number, n: number): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const x = -w + (2 * w * i) / (n - 1);
    return { x, y: y + bend * (1 - (x / w) ** 2) };
  });
}

function ring(cx: number, cy: number, r: number, n: number): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

const mirror = (pts: Point[]): Point[] => [...pts, ...pts.map((p) => ({ x: -p.x, y: p.y }))];

/** Two-dot eyes, as in the original smile. */
const EYES: Point[] = mirror([
  { x: -0.3, y: -0.28 },
  { x: -0.34, y: -0.22 },
]);

export const FACES: Record<FaceSymbol, Point[]> = {
  // The original smile (unchanged): a wide grin and two eyes.
  smile: [...mouth(0.42, 0.18, 0.2, 11), ...EYES],
  // Sad: a frown, brows raised in the middle, and a tear under one eye.
  sad: [
    ...mouth(0.32, 0.38, -0.13, 9),
    ...EYES,
    ...mirror(line(-0.42, -0.36, -0.22, -0.44, 3)),
    { x: -0.32, y: -0.08 },
    { x: -0.32, y: 0.0 },
  ],
  // Angry (a comic huff): brows in a V, a small tight frown.
  angry: [...mouth(0.22, 0.34, -0.07, 7), ...EYES, ...mirror(line(-0.44, -0.46, -0.2, -0.34, 4))],
  // Embarrassed: eyes squeezed into happy arcs, a small wobbly mouth, /// blush on both cheeks.
  embarrassed: [
    ...mirror([
      { x: -0.4, y: -0.22 },
      { x: -0.31, y: -0.29 },
      { x: -0.22, y: -0.22 },
    ]),
    ...Array.from({ length: 7 }, (_, i) => {
      const x = -0.18 + (0.36 * i) / 6;
      return { x, y: 0.3 + 0.035 * Math.sin(i * 2.2) };
    }),
    ...mirror([0.36, 0.45, 0.54].flatMap((x) => line(-x, 0.0, -x - 0.05, 0.1, 2))),
  ],
  // Goofy: one big round eye, one small, a lopsided grin with the tongue out.
  goofy: [
    ...ring(-0.3, -0.26, 0.11, 8),
    { x: 0.3, y: -0.24 },
    ...mouth(0.36, 0.2, 0.12, 9).map((p) => ({ x: p.x, y: p.y + 0.06 * (p.x / 0.36) })),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (Math.PI * i) / 4;
      return { x: 0.12 + 0.09 * Math.cos(a), y: 0.36 + 0.09 * Math.sin(a) };
    }),
  ],
  // Cringe: eyes squeezed shut (> <), a clenched grimace showing teeth.
  cringe: [
    ...mirror([
      { x: -0.4, y: -0.33 },
      { x: -0.29, y: -0.26 },
      { x: -0.4, y: -0.19 },
    ]),
    ...line(-0.3, 0.2, 0.3, 0.2, 7),
    ...line(-0.3, 0.36, 0.3, 0.36, 7),
    ...[-0.15, 0, 0.15].map((x) => ({ x, y: 0.28 })),
  ],
};
