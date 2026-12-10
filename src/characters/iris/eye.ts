import type { Formation, FormationSlot } from '../../core';

/**
 * Iris's body: one eye. A cool metal bezel ring, a dark gap, then a red lens
 * whose light concentrates toward a hot core. The lens glows brighter while
 * Iris speaks (slot `pulse`).
 */
const BEZEL: readonly [number, number, number] = [176, 184, 196];
const LENS: readonly [number, number, number] = [232, 34, 30];
const CORE: readonly [number, number, number] = [255, 196, 150];
export const EYE_RADIUS = { bezel: 1.25, lens: 0.92, core: 0.16 } as const;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function eyeSlots(n: number): FormationSlot[] {
  if (n <= 0) return [];
  const core = Math.max(1, Math.round(n * 0.04));
  const bezel = Math.round(n * 0.3);
  const lens = Math.max(0, n - core - bezel);
  const out: FormationSlot[] = [];
  // Core first: the most important dots.
  for (let i = 0; i < core; i++) {
    const r = EYE_RADIUS.core * Math.sqrt((i + 0.5) / core);
    const a = i * GOLDEN;
    out.push({ x: r * Math.cos(a), y: r * Math.sin(a), lum: 2.4, rgb: CORE, pulse: 1 });
  }
  // Lens: sunflower-packed disc; light falls off from the centre.
  for (let i = 0; i < lens; i++) {
    const u = (i + 0.5) / lens;
    const r = EYE_RADIUS.core + (EYE_RADIUS.lens - EYE_RADIUS.core) * Math.sqrt(u);
    const a = (i + core) * GOLDEN;
    const k = r / EYE_RADIUS.lens;
    out.push({ x: r * Math.cos(a), y: r * Math.sin(a), lum: 0.35 + 1.45 * Math.exp(-((k / 0.45) ** 2)), rgb: LENS, pulse: 1 - k * 0.7 });
  }
  // Bezel: an even ring.
  for (let i = 0; i < bezel; i++) {
    const a = (i / bezel) * Math.PI * 2 - Math.PI / 2;
    out.push({ x: EYE_RADIUS.bezel * Math.cos(a), y: EYE_RADIUS.bezel * Math.sin(a), lum: 0.55, rgb: BEZEL, pulse: 0 });
  }
  return out;
}

export const EYE: Formation = { slots: eyeSlots, glow: [200, 30, 24] };
