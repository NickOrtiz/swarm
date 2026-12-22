/**
 * Mote's nest (docs/NEST.md): a shallow woven bowl laid from some of its own dots, where it sleeps
 * and sits out quiet mode. Pure geometry and timing; coordinates are body units relative to the
 * resting spot (y down).
 */
export interface NestSlot {
  x: number;
  y: number;
  /** -1 far side of the rim … 1 near side. */
  depth: number;
  /** 0..1: when it is laid, going once round the rim and then down the weave. */
  order: number;
}

/** The share of the dots that make the nest. */
const SHARE = 0.18;
const RIM = { halfWidth: 1.12, halfHeight: 0.16, y: 0.46 } as const;
/** Laying the whole rim, and one dot's trip to its place (s). */
export const LAY_S = 1.6;
const DOT_S = 0.5;
/** Going to bed, from the first dot to lying still (s). */
export const BED_S = 3;
/** It must have been still this long before it starts (it may be about to head home) (s). */
export const NEST_STILL_S = 0.4;

export function nestLayout(particles: number): NestSlot[] {
  const total = Math.max(16, Math.round(particles * SHARE));
  const rows = [0.3, 0.26, 0.21].map((f) => Math.round(total * f)); // front rim, then the weave below it
  const back = total - rows[0]! - rows[1]! - rows[2]!;
  const out: NestSlot[] = [];
  const at = (angle: number, row: number, order: number) => {
    const w = RIM.halfWidth * (1 - 0.17 * row);
    const h = RIM.halfHeight + 0.1 * row;
    out.push({ x: w * Math.cos(angle), y: RIM.y + 0.16 * row + h * Math.sin(angle), depth: Math.sin(angle), order });
  };
  for (let i = 0; i < back; i++) at(Math.PI + (Math.PI * (i + 0.5)) / back, 0, (0.35 * i) / back);
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++) at((Math.PI * (i + 0.5)) / count, row, 0.35 + 0.2 * row + (0.25 * i) / count);
  });
  return out;
}

const ease = (u: number) => {
  const c = Math.min(1, Math.max(0, u));
  return c * c * (3 - 2 * c);
};

/** How far a dot is into its place, `t` seconds after laying began. */
export function laid(slot: NestSlot, t: number): number {
  return ease((t - slot.order * (LAY_S - DOT_S)) / DOT_S);
}

/** Going to bed: up off the ground, once round, down into the bowl, one long breath out. */
export function bedMove(t: number): { ox: number; oy: number; swell: number } {
  const up = ease(t / 0.35) * (1 - ease((t - LAY_S) / 0.7));
  const out = t < 2.2 || t > BED_S ? 0 : Math.sin((Math.PI * (t - 2.2)) / (BED_S - 2.2));
  return { ox: -0.24 * Math.sin((2 * Math.PI * t) / LAY_S) * up, oy: -0.55 * up, swell: 0.16 * out };
}
