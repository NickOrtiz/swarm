import { hash01, type FigureFrame, type FigurePose, type Formation, type FormationSlot } from '../../core';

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

/**
 * A living eye, not a still image. The lens turns one way and the bezel the
 * other; the whole eye breathes; each dot bobs on its own small orbit. The
 * glow changes in phases (a slow swell, ripples from the core, a glint around
 * the bezel), and while Iris speaks the voice outweighs those phases: the core
 * opens and flares, the lens widens and brightens.
 */
export function eyeMotion(slot: FormationSlot, f: FigureFrame): FigurePose {
  const { t, voice, motion: m, id } = f;
  const r0 = Math.hypot(slot.x, slot.y);
  const a0 = Math.atan2(slot.y, slot.x);
  const ring = slot.pulse === 0; // bezel dots
  const a = a0 + m * (ring ? -0.05 : 0.11) * t;
  const breathe = (1 + m * 0.018 * Math.sin(t * 0.8)) * (ring ? 1 : 1 + 0.07 * voice) * (r0 < 0.22 ? 1 + 0.6 * voice : 1);
  const bob = m * (ring ? 0.018 : 0.04) * (0.5 + 0.5 * slot.pulse);
  const x = r0 * breathe * Math.cos(a) + bob * Math.sin(t * (0.7 + hash01(id, 31) * 0.6) + id * 1.7);
  const y = r0 * breathe * Math.sin(a) + bob * Math.cos(t * (0.6 + hash01(id, 53) * 0.6) + id * 2.3);
  const swell = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / 5);
  const ripple = Math.sin(t * 1.9 - r0 * 5.5);
  const glint = Math.max(0, Math.cos(a0 - t * 0.7)) ** 14;
  const idle = 1 - 0.6 * voice;
  const live = ring ? 1 + 1.1 * glint + 0.12 * swell + 0.4 * voice : (0.82 + 0.3 * swell * idle) * (1 + 0.2 * ripple * slot.pulse * idle);
  return { x, y, lum: slot.lum * live * (1 + 1.8 * voice * slot.pulse + 0.3 * voice) };
}

export const EYE: Formation = { slots: eyeSlots, glow: [200, 30, 24], animate: eyeMotion };
