import { hash01, type FigureFrame, type FigurePose, type Formation, type FormationSlot } from '../../core';

/**
 * Void's body: a black hole drawn in dots. Original particle art built from
 * the physics (an unlit shadow, a thin bright ring at its edge, a tilted disk
 * of light orbiting it), not from any film's render.
 *
 * - **Shadow:** no dots at the centre, and the light behind the figure leaves it unlit.
 * - **Ring:** a thin bright ring hugging the shadow.
 * - **Disk:** a tilted disk, seen a little from above. Inner dots orbit faster
 *   than outer ones (as real orbits do), the side turning toward you is
 *   brighter, and the far side passes behind the shadow.
 * - **Drift:** a few dots slowly spiral inward and fade at the ring.
 * - **Speaking:** the disk swells a little and waves of light run outward.
 */

type Band = 'ring' | 'disk' | 'drift';
/** A slot that also remembers its orbit (radius, starting angle) and band. */
interface DiskSlot extends FormationSlot {
  band: Band;
  r: number;
  a: number;
}

export const DISK = {
  /** The unlit shadow (body units). */
  shadow: 0.4,
  ring: 0.47,
  inner: 0.62,
  outer: 1.45,
  /** Vertical squash of the disk: how far it is tilted toward you (1 = face-on). */
  tilt: 0.34,
} as const;

const RING_RGB: readonly [number, number, number] = [255, 240, 214];
const INNER_RGB: readonly [number, number, number] = [255, 196, 122];
const OUTER_RGB: readonly [number, number, number] = [176, 150, 232];
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function mixRgb(a: readonly number[], b: readonly number[], k: number): [number, number, number] {
  return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * k)) as [number, number, number];
}

function place(band: Band, r: number, a: number, lum: number, rgb: readonly [number, number, number], pulse: number): DiskSlot {
  const squash = band === 'ring' ? 1 : DISK.tilt;
  return { band, r, a, x: r * Math.cos(a), y: r * Math.sin(a) * squash, lum, rgb, pulse };
}

export function diskSlots(n: number): FormationSlot[] {
  if (n <= 0) return [];
  const ring = Math.max(1, Math.round(n * 0.16));
  const drift = Math.round(n * 0.06);
  const disk = Math.max(0, n - ring - drift);
  const out: DiskSlot[] = [];
  // The ring first: the dots that make it read as a black hole.
  for (let i = 0; i < ring; i++) out.push(place('ring', DISK.ring, (i / ring) * Math.PI * 2, 1.9, RING_RGB, 1));
  // The disk, inner (hot, bright) to outer (cool, dim); denser toward the inside.
  for (let i = 0; i < disk; i++) {
    const u = (i + 0.5) / disk;
    const k = u ** 1.4;
    const r = DISK.inner + (DISK.outer - DISK.inner) * k;
    out.push(place('disk', r, i * GOLDEN, 1.35 - 0.85 * k, mixRgb(INNER_RGB, OUTER_RGB, k), 0.9 - 0.5 * k));
  }
  for (let i = 0; i < drift; i++) out.push(place('drift', DISK.outer, i * GOLDEN * 3, 0.9, INNER_RGB, 0.5));
  return out;
}

/** Orbital speed (rad/s) at radius r: faster inside, like real orbits (∝ r^-1.5). */
function omega(r: number): number {
  return 0.32 * (r / DISK.inner) ** -1.5;
}

export function diskMotion(slot: FormationSlot, f: FigureFrame): FigurePose {
  const s = slot as DiskSlot;
  const { t, voice, motion: m, id } = f;
  // Slow breathing light (~7 s), and waves running outward while it speaks.
  const breath = 0.88 + 0.12 * Math.sin((t * Math.PI * 2) / 7);
  if (s.band === 'ring') {
    const a = s.a + m * 0.05 * t;
    const r = s.r * (1 + 0.04 * voice) + m * 0.008 * Math.sin(t * 1.3 + id);
    return { x: r * Math.cos(a), y: r * Math.sin(a), lum: s.lum * breath * (1 + 1.2 * voice) };
  }
  let r = s.r;
  let a: number;
  let fade = 1;
  if (s.band === 'drift') {
    // Spiral in from the outer edge over ~9–14 s, fading in at the start and out at the ring.
    const period = 9 + 5 * hash01(id, 71);
    const phase = (t * m / period + hash01(id, 73)) % 1;
    r = DISK.outer + (DISK.ring + 0.04 - DISK.outer) * phase ** 1.6;
    a = s.a + phase * 9;
    fade = Math.min(1, phase / 0.1, (1 - phase) / 0.15);
  } else {
    a = s.a + m * omega(r) * t;
  }
  r *= 1 + 0.06 * voice; // speaking: the disk swells a little
  r += m * 0.015 * Math.sin(t * (0.5 + hash01(id, 79) * 0.5) + id);
  const x = r * Math.cos(a);
  const y = r * Math.sin(a) * DISK.tilt;
  // The side turning toward you is brighter; the far side passes behind the shadow.
  const beaming = 1 + 0.4 * Math.cos(a);
  const behind = y < 0 && Math.hypot(x, y) < DISK.shadow ? 0.06 : 1;
  const wave = 1 + 0.7 * voice * Math.max(0, Math.sin(t * 3.2 - r * 6));
  return { x, y, lum: s.lum * breath * beaming * behind * fade * wave * (1 + 0.3 * voice * s.pulse) };
}

export const BLACK_HOLE: Formation = { slots: diskSlots, glow: [214, 156, 92], hole: DISK.shadow, animate: diskMotion };
