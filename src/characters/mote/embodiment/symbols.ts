import { isFaceSymbol, type FaceSymbol, type SymbolId } from '../../../core';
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

const SHAPES: Record<Exclude<SymbolId, FaceSymbol>, () => Point[]> = {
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
  heart: () =>
    sample([
      Array.from({ length: 49 }, (_, i) => {
        const t = (Math.PI * 2 * i) / 48;
        return [0.054 * 16 * Math.sin(t) ** 3, -0.054 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) - 0.05] as [number, number];
      }),
    ]),
  star: () =>
    sample([
      Array.from({ length: 11 }, (_, i) => {
        const a = -Math.PI / 2 + (Math.PI * i) / 5;
        const r = i % 2 ? 0.38 : 0.92;
        return [Math.cos(a) * r, Math.sin(a) * r + 0.05] as [number, number];
      }),
    ]),
  snowflake: () => {
    const arms: Stroke[] = [];
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI * k) / 3 - Math.PI / 2;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      arms.push([[0, 0], [ux * 0.88, uy * 0.88]]);
      const bx = ux * 0.52;
      const by = uy * 0.52;
      for (const side of [-1, 1]) {
        const b = a + side * 0.75;
        arms.push([[bx, by], [bx + Math.cos(b) * 0.26, by + Math.sin(b) * 0.26]]);
      }
    }
    return sample(arms);
  },
  sun: () =>
    sample([
      arc(0, 0, 0.4, 0, Math.PI * 2, 20),
      ...Array.from({ length: 8 }, (_, k) => {
        const a = (Math.PI * k) / 4;
        return [[Math.cos(a) * 0.62, Math.sin(a) * 0.62], [Math.cos(a) * 0.92, Math.sin(a) * 0.92]] as Stroke;
      }),
    ]),
  cloud: () =>
    sample([
      arc(-0.5, 0.05, 0.28, Math.PI * 0.5, Math.PI * 1.6, 12),
      arc(-0.05, -0.15, 0.4, Math.PI * 1.05, Math.PI * 1.95, 14),
      arc(0.45, 0.02, 0.33, Math.PI * 1.35, Math.PI * 2.5, 14),
      [[0.45, 0.35], [-0.5, 0.33]],
    ]),
  raindrop: () => sample([[[0, -0.85], ...arc(0, 0.25, 0.5, -Math.PI * 0.17, Math.PI * 1.17, 20), [0, -0.85]]]),
  note: () =>
    sample([
      arc(-0.25, 0.55, 0.25, 0, Math.PI * 2, 14),
      [[0, 0.55], [0, -0.8], [0.45, -0.45], [0.35, -0.15]],
    ]),
};

/** Shapes only Mote forms (seasonal habits); not part of the shared request vocabulary. */
const MOTE_SHAPES = {
  snowman: () =>
    sample([arc(0, 0.5, 0.4, 0, Math.PI * 2, 22), arc(0, -0.13, 0.28, 0, Math.PI * 2, 16), arc(0, -0.6, 0.19, 0, Math.PI * 2, 12)]),
  tree: () =>
    sample([
      [[0, -0.9], [-0.45, -0.3], [-0.25, -0.3], [-0.65, 0.3], [-0.4, 0.3], [-0.8, 0.65], [0.8, 0.65], [0.4, 0.3], [0.65, 0.3], [0.25, -0.3], [0.45, -0.3], [0, -0.9]],
      [[0, 0.65], [0, 0.9]],
    ]),
  pumpkin: () => {
    const strokes: Stroke[] = [
      arc(0, 0.15, 0.62, 0, Math.PI * 2, 26),
      // Two ribs from stem to base, bulging apart (left and right segments).
      arc(0.49, 0.15, 0.79, (Math.PI * 128) / 180, (Math.PI * 232) / 180, 10),
      arc(-0.49, 0.15, 0.79, (-Math.PI * 52) / 180, (Math.PI * 52) / 180, 10),
      [[0, -0.47], [0.08, -0.72]],
    ];
    // Pumpkins are wider than tall.
    return sample(strokes.map((stroke) => stroke.map(([x, y]) => [x * 1.25, y] as [number, number])));
  },
} as const;
export type MoteShape = keyof typeof MOTE_SHAPES;
export const MOTE_SHAPE_IDS = Object.keys(MOTE_SHAPES) as MoteShape[];

/** Dot positions for a symbol or Mote shape, or [] for things expressed another way (faces form on the body). */
export function symbolPoints(id: SymbolId | MoteShape): Point[] {
  if (isFaceSymbol(id)) return [];
  if (id in MOTE_SHAPES) return MOTE_SHAPES[id as MoteShape]();
  return SHAPES[id as Exclude<SymbolId, FaceSymbol>]();
}

export function isFigureId(id: string): id is SymbolId | MoteShape {
  return id in SHAPES || id in MOTE_SHAPES || isFaceSymbol(id);
}
