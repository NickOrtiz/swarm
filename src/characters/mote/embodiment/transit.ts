import type { Point } from './font';

/**
 * Leaving this screen for another, and arriving from one (docs/TRAVEL.md): Mote gathers, then streams
 * off the edge in a ribbon of its own dots, and streams in the same way. It may hold a message as a
 * small folded note, which opens once it has arrived. Pure functions of time; the body steers its dots.
 */
export const LEAVE_S = 1.3;
export const ARRIVE_S = 1.3;
/** Arriving with a note: how long it stays open before its dots go back into the body. */
export const NOTE_OPEN_S = 2.6;
/** Gathering before the first dot goes (share of leaving). */
const GATHER = 0.28;
/** How long one dot takes (share of the whole). */
const FLIGHT = 0.42;
/** The note goes first: it's above the body, which follows it up instead of passing through it. */
export const NOTE_RANK = 0;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => v * v * (3 - 2 * v);

/** 0 at home … 1 past the edge, for a dot `rank` (0 first … 1 last) of the way back in the ribbon. */
export function leaving(t: number, rank: number): number {
  const u = clamp01(t / LEAVE_S);
  const from = GATHER + rank * (1 - GATHER - FLIGHT);
  const k = clamp01((u - from) / FLIGHT);
  return k * k * (2 - k); // slow to let go, then away
}

/** 1 past the edge … 0 home. */
export function arriving(t: number, rank: number): number {
  const u = clamp01(t / ARRIVE_S);
  const k = clamp01((u - rank * (1 - FLIGHT)) / FLIGHT);
  return 1 - smooth(k);
}

/** Drawn in before leaving: 0 … 1, easing off as the ribbon runs out. */
export function gathering(t: number): number {
  const u = clamp01(t / LEAVE_S);
  return smooth(clamp01(u / GATHER));
}

/** The ribbon's wave across its path, in body units. */
export function ribbon(away: number, rank: number, time: number): number {
  return 0.42 * Math.sin(Math.PI * clamp01(away)) * Math.sin(time * 5 - rank * 5 + away * 4);
}

/** How open the note is, `t` seconds after arriving began. */
export function noteOpen(t: number): number {
  return smooth(clamp01((t - ARRIVE_S) / 0.5));
}

/** 0..1: the note is still held (then its dots return to the body). */
export function noteHeld(t: number): number {
  return 1 - smooth(clamp01((t - ARRIVE_S - NOTE_OPEN_S) / 0.5));
}

export interface NoteSpot {
  shut: Point;
  open: Point;
}

/** The note above the body: folded, an envelope with its flap; open, a sheet with lines of writing. */
export function noteLayout(): NoteSpot[] {
  const spots: NoteSpot[] = [];
  const add = (sx: number, sy: number, ox: number, oy: number) => spots.push({ shut: { x: sx, y: sy }, open: { x: ox, y: oy } });
  const W = 0.36; // half width, folded
  const H = 0.23;
  const OW = 0.4;
  const OH = 0.52;
  // The outline: 8 dots along the top and bottom, 3 down each side.
  for (let i = 0; i < 8; i++) {
    const u = -1 + (2 * i) / 7;
    add(u * W, -H, u * OW, -OH);
    add(u * W, H, u * OW, OH);
  }
  for (let i = 1; i <= 3; i++) {
    const v = -1 + i / 2;
    add(-W, v * H, -OW, v * OH);
    add(W, v * H, OW, v * OH);
  }
  // The flap becomes the lines of writing.
  for (let i = 0; i < 9; i++) {
    const u = -1 + (2 * i) / 8;
    const row = i % 3;
    add(u * W * 0.86, -H + (1 - Math.abs(u)) * H * 1.15 + 0.02, -0.24 + Math.floor(i / 3) * (row === 2 ? 0.14 : 0.23), -0.24 + row * 0.24);
  }
  return spots;
}
