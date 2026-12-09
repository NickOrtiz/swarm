import type { SymbolId } from '../../../core';
import { textDots, type Point } from './font';

/**
 * Original dot-drawn symbols for Mote, sampled from simple vector strokes.
 * Coordinates are world units centred on (0, 0), about 2 units tall.
 */
const STEP = 0.14;

type Stroke = Array<[number, number]>;

function sample(strokes: Stroke[], scale = 1): Point[] {
  const pts: Point[] = [];
  for (const s of strokes) {
    for (let i = 0; i < s.length - 1; i++) {
      const [x0, y0] = s[i]!;
      const [x1, y1] = s[i + 1]!;
      const len = Math.hypot(x1 - x0, y1 - y0) * scale;
      const n = Math.max(1, Math.round(len / STEP));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) {
        pts.push({ x: (x0 + ((x1 - x0) * k) / n) * scale, y: (y0 + ((y1 - y0) * k) / n) * scale });
      }
    }
  }
  // Drop near-duplicates where strokes meet.
  return pts.filter((p, i) => pts.findIndex((q) => Math.hypot(p.x - q.x, p.y - q.y) < STEP * 0.5) === i);
}

function arc(cx: number, cy: number, r: number, from: number, to: number, segments = 24): Stroke {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / segments;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as [number, number];
  });
}

function polygon(n: number, r: number, rot: number): Stroke {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = rot + (Math.PI * 2 * i) / n;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
}

const glyph = (ch: string, pitch = 0.26): Point[] => textDots(ch).map((p) => ({ x: p.x * pitch, y: p.y * pitch }));

const SHAPES: Record<Exclude<SymbolId, 'smile'>, () => Point[]> = {
  question: () => glyph('?'),
  exclamation: () => glyph('!'),
  check: () => sample([[[-0.8, 0], [-0.25, 0.6], [0.85, -0.7]]]),
  cross: () =>
    sample([
      [[-0.7, -0.7], [0.7, 0.7]],
      [[0.7, -0.7], [-0.7, 0.7]],
    ]),
  arrow: () =>
    sample([
      [[-0.9, 0], [0.9, 0]],
      [[0.4, -0.5], [0.9, 0], [0.4, 0.5]],
    ]),
  ellipsis: () =>
    [-0.6, 0, 0.6].flatMap((x) => [
      { x: x - 0.07, y: 0.05 },
      { x: x + 0.07, y: 0.05 },
      { x, y: -0.07 },
    ]),
  lightbulb: () =>
    sample([
      arc(0, -0.3, 0.6, Math.PI * 0.75, Math.PI * 2.25),
      [[-0.42, 0.12], [-0.28, 0.5], [0.28, 0.5], [0.42, 0.12]],
      [[-0.25, 0.68], [0.25, 0.68]],
      [[-0.15, 0.84], [0.15, 0.84]],
    ]),
  hourglass: () =>
    sample([
      [[-0.55, -0.85], [0.55, -0.85], [-0.55, 0.85], [0.55, 0.85], [-0.55, -0.85]],
    ]),
  warning: () => [
    ...sample([[[0, -0.85], [0.9, 0.7], [-0.9, 0.7], [0, -0.85]]]),
    ...sample([[[0, -0.35], [0, 0.2]]]),
    { x: 0, y: 0.45 },
  ],
  stop: () => sample([polygon(8, 0.85, Math.PI / 8)]),
};

/** Dot positions for a symbol, or [] for symbols expressed another way (smile). */
export function symbolPoints(id: SymbolId): Point[] {
  return id === 'smile' ? [] : SHAPES[id]();
}
