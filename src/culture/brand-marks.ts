/**
 * Brand marks: a brand's logo, simplified into a few shapes that a particle
 * character can form with its own dots while it presents an answer about the
 * brand (director request, 2026-12-11).
 *
 * Rights: logos are other companies' trademarks, and this repository is
 * public. Marks are therefore NOT committed: each lives in a git-ignored
 * `src/culture/marks/<brand-id>.local.json` on the owner's machine, drawn by
 * hand from simple shapes (no copied image files). Without a local file, the
 * brand still shows its colours only. Owner's call whether to publish
 * recordings that show them.
 *
 * Local files are treated as untrusted data: validated, bounded, never
 * executed. A mark is drawn in a box from −1 to 1 on each axis (y down).
 */

export type MarkShape =
  /** A disc, ring or ring segment. Angles in degrees, clockwise from +x (screen coordinates). */
  | { kind: 'circle'; cx: number; cy: number; r: number; inner?: number; from?: number; to?: number; color: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; color: string }
  /** The part of a circle above or below a sine wave y = y0 + amp·sin(π·cycles·x + phase). */
  | { kind: 'wave'; side: 'above' | 'below'; cx: number; cy: number; r: number; y0: number; amp: number; cycles: number; phase: number; color: string }
  /** A thick line through points. */
  | { kind: 'stroke'; points: [number, number][]; width: number; color: string };

export interface BrandMark {
  /** The brand id it belongs to (see brands.ts). */
  brand: string;
  /** Shapes painted in order; later shapes cover earlier ones. Color "none" cuts a gap. */
  shapes: MarkShape[];
}

export interface MarkDot {
  x: number;
  y: number;
  rgb: readonly [number, number, number];
}

const HEX = /^#[0-9a-f]{6}$/i;
const MAX_SHAPES = 24;
const MAX_POINTS = 64;
const num = (v: unknown, lo = -4, hi = 4): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const color = (v: unknown): v is string => typeof v === 'string' && (v === 'none' || HEX.test(v));

/** Validate a mark read from a local file. Returns null if anything is off (no partial marks). */
export function parseBrandMark(raw: unknown): BrandMark | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { brand?: unknown; shapes?: unknown };
  if (typeof r.brand !== 'string' || !/^[a-z0-9-]{1,40}$/.test(r.brand)) return null;
  if (!Array.isArray(r.shapes) || !r.shapes.length || r.shapes.length > MAX_SHAPES) return null;
  const shapes: MarkShape[] = [];
  for (const s of r.shapes as Record<string, unknown>[]) {
    if (!s || typeof s !== 'object' || !color(s.color)) return null;
    switch (s.kind) {
      case 'circle':
        if (!num(s.cx) || !num(s.cy) || !num(s.r, 0.01, 4)) return null;
        if (s.inner !== undefined && !num(s.inner, 0, 4)) return null;
        if ((s.from !== undefined && !num(s.from, -720, 720)) || (s.to !== undefined && !num(s.to, -720, 720))) return null;
        shapes.push({ kind: 'circle', cx: s.cx, cy: s.cy, r: s.r, color: s.color, ...(s.inner !== undefined ? { inner: s.inner as number } : {}), ...(s.from !== undefined ? { from: s.from as number } : {}), ...(s.to !== undefined ? { to: s.to as number } : {}) });
        break;
      case 'rect':
        if (!num(s.x) || !num(s.y) || !num(s.w, 0.01, 8) || !num(s.h, 0.01, 8)) return null;
        shapes.push({ kind: 'rect', x: s.x, y: s.y, w: s.w, h: s.h, color: s.color });
        break;
      case 'wave':
        if ((s.side !== 'above' && s.side !== 'below') || !num(s.cx) || !num(s.cy) || !num(s.r, 0.01, 4) || !num(s.y0) || !num(s.amp) || !num(s.cycles, 0, 8) || !num(s.phase, -20, 20)) return null;
        shapes.push({ kind: 'wave', side: s.side, cx: s.cx, cy: s.cy, r: s.r, y0: s.y0, amp: s.amp, cycles: s.cycles, phase: s.phase, color: s.color });
        break;
      case 'stroke': {
        const pts = s.points;
        if (!Array.isArray(pts) || pts.length < 2 || pts.length > MAX_POINTS || !num(s.width, 0.01, 2)) return null;
        if (!pts.every((p) => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]))) return null;
        shapes.push({ kind: 'stroke', points: (pts as [number, number][]).map(([x, y]) => [x, y]), width: s.width, color: s.color });
        break;
      }
      default:
        return null;
    }
  }
  return { brand: r.brand, shapes };
}

function inside(s: MarkShape, x: number, y: number): boolean {
  switch (s.kind) {
    case 'circle': {
      const d = Math.hypot(x - s.cx, y - s.cy);
      if (d > s.r || d < (s.inner ?? 0)) return false;
      if (s.from === undefined || s.to === undefined) return true;
      const a = ((Math.atan2(y - s.cy, x - s.cx) * 180) / Math.PI + 360) % 360;
      const from = ((s.from % 360) + 360) % 360;
      const span = (((s.to - s.from) % 360) + 360) % 360;
      return (a - from + 360) % 360 <= span;
    }
    case 'rect':
      return x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h;
    case 'wave': {
      if (Math.hypot(x - s.cx, y - s.cy) > s.r) return false;
      const wy = s.y0 + s.amp * Math.sin(Math.PI * s.cycles * x + s.phase);
      return s.side === 'above' ? y < wy : y > wy;
    }
    case 'stroke': {
      const half = s.width / 2;
      for (let i = 1; i < s.points.length; i++) {
        const [ax, ay] = s.points[i - 1]!;
        const [bx, by] = s.points[i]!;
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= half) return true;
      }
      return false;
    }
  }
}

/** The colour at a point (the last shape covering it), or null (empty or cut). */
function colorAt(mark: BrandMark, x: number, y: number): string | null {
  let c: string | null = null;
  for (const s of mark.shapes) if (inside(s, x, y)) c = s.color;
  return c === 'none' ? null : c;
}

function hex(c: string): readonly [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Dots for a mark: an even grid, as fine as needed to use up to `budget` dots (spare dots of
 * the body then step aside). Deterministic; scaled by `size` (half-width, body units).
 */
export function sampleMark(mark: BrandMark, budget: number, size = 1.15): MarkDot[] {
  const grid = (step: number) => {
    const out: MarkDot[] = [];
    // Offset alternate rows a little: reads rounder than a square grid.
    for (let row = 0, y = -1; y <= 1.0001; y += step, row++) {
      for (let x = -1 + (row % 2 ? step / 2 : 0); x <= 1.0001; x += step) {
        const c = colorAt(mark, x, y);
        if (c) out.push({ x: x * size, y: y * size, rgb: hex(c) });
      }
    }
    return out;
  };
  let lo = 0.03;
  let hi = 0.5;
  let best = grid(hi);
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    const g = grid(mid);
    if (g.length > budget) lo = mid;
    else {
      hi = mid;
      best = g;
    }
  }
  return best;
}

/**
 * Local marks (git-ignored `marks/*.local.json`), validated; bundled only on the machine that
 * has them. A file that fails validation is skipped.
 */
export function localMarks(): Map<string, BrandMark> {
  const files = import.meta.glob<unknown>('./marks/*.local.json', { eager: true, import: 'default' });
  const out = new Map<string, BrandMark>();
  for (const raw of Object.values(files)) {
    const m = parseBrandMark(raw);
    if (m) out.set(m.brand, m);
  }
  return out;
}
