import type { Point } from './font';

/**
 * Mote's focus-session hourglass, made of its own dots: a frame, sand that
 * drains from the top bowl to the bottom one as the session's time passes, and
 * a thin trickle through the neck. Pure geometry; coordinates are body units
 * relative to the centre of mass (y down).
 */
export const HOURGLASS = { halfHeight: 1.25, halfWidth: 0.85, neck: 0.07 } as const;
/** Dots that keep a trickle falling through the neck while sand remains. */
export const STREAM_DOTS = 3;

export interface HourglassLayout {
  frame: Point[];
  /** Top-bowl sand slots, nearest the neck first (sand settles from the bottom up). */
  top: Point[];
  /** Bottom-bowl sand slots, deepest first. */
  bottom: Point[];
  /** Number of sand dots (≤ slots in each bowl). */
  sand: number;
}

const { halfHeight: H, halfWidth: W, neck: N } = HOURGLASS;

/** Inner half-width of the glass at height y (|y| ≤ H). */
const widthAt = (y: number) => N + (W - N) * (Math.abs(y) / H);

export function hourglassLayout(particles: number): HourglassLayout {
  const frame: Point[] = [];
  const pitch = 0.13;
  for (const y of [-H, H]) for (let x = -W; x <= W + 1e-9; x += (2 * W) / Math.round((2 * W) / pitch)) frame.push({ x, y });
  const sideLen = Math.hypot(W - N, H);
  const steps = Math.max(4, Math.round(sideLen / pitch));
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (let i = 1; i < steps; i++) {
        const t = i / steps; // from the cap's corner toward the neck
        frame.push({ x: sx * (W - (W - N) * t), y: sy * H * (1 - t) });
      }
    }
  }
  frame.push({ x: -N, y: 0 }, { x: N, y: 0 });
  const sand = Math.max(12, Math.min(Math.floor((particles - frame.length - STREAM_DOTS) * 0.75), 140));
  // Grid spacing so each bowl holds a little more than all the sand.
  const area = (W + N) * H;
  const d = Math.sqrt(area / (sand * 1.25));
  const inset = 0.09;
  const slots = (sign: -1 | 1): Point[] => {
    const out: Point[] = [];
    for (let y = d / 2 + 0.06; y < H - inset; y += d * 0.87) {
      const half = widthAt(y) - inset;
      const row = Math.floor((2 * half) / d);
      if (row < 0) continue;
      const off = -((row * d) / 2);
      for (let i = 0; i <= row; i++) out.push({ x: off + i * d, y: sign * y });
    }
    return out;
  };
  // Top bowl: sand rests on the bottom of the bowl, i.e. nearest the neck first.
  const top = slots(-1).sort((a, b) => b.y - a.y || Math.abs(a.x) - Math.abs(b.x));
  // Bottom bowl: piles up from the bottom, centre first (a little mound).
  const bottom = slots(1).sort((a, b) => b.y - a.y || Math.abs(a.x) - Math.abs(b.x));
  return { frame, top, bottom, sand: Math.min(sand, top.length, bottom.length) };
}

/** How many sand dots remain in the top bowl at a given progress (0 = full, 1 = empty). */
export function sandAbove(sand: number, progress: number): number {
  const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  return Math.round(sand * (1 - p));
}

/**
 * Where sand dot `i` (0 = first to stay, sand-1 = first to drain) sits, given
 * how many remain above. Dots that left the top recently fall via the neck.
 */
export function sandSlot(layout: HourglassLayout, i: number, above: number): Point {
  if (i < above) return layout.top[i]!;
  return layout.bottom[layout.sand - 1 - i]!;
}

/** A trickle dot's position: falling from the neck to the top of the bottom pile. */
export function streamPoint(layout: HourglassLayout, j: number, time: number, above: number): Point {
  const pileTop = layout.bottom[Math.max(0, layout.sand - above - 1)]?.y ?? H * 0.9;
  const u = (time * 1.6 + j / STREAM_DOTS) % 1;
  return { x: 0.01 * Math.sin(time * 9 + j), y: u * Math.max(0.1, pileTop - 0.05) };
}
