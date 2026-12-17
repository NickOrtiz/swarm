import type { MotePlan } from './render-plan';

/**
 * Is a point on Mote? Answered from the same draw plan the renderers use, so
 * it matches what's on screen, whatever shape Mote has taken (a sign, a face,
 * a prop, a stray dot running off).
 *
 * A point counts if it lies within `padPx` of a visible dot. The padding fills
 * the gaps between dots, so clicking "into" the body hits it rather than the
 * app underneath. Faint dots (fading in or out) don't count.
 *
 * The desktop shell uses this to decide whether a click goes to Mote or passes
 * through to the app below (COMPANIONSHIP.md, item 32). Pure; no DOM.
 */
export const HIT_MIN_ALPHA = 0.15;

export function hitPlan(plan: MotePlan, x: number, y: number, padPx: number): boolean {
  const pad2 = padPx * padPx;
  for (const d of plan.dots) {
    if (d.alpha < HIT_MIN_ALPHA) continue;
    const dx = d.x - x;
    const dy = d.y - y;
    const reach = d.r + padPx;
    if (dx * dx + dy * dy <= Math.max(pad2, reach * reach)) return true;
  }
  return false;
}

/**
 * The rectangle around Mote's visible dots, padded; null when nothing is
 * visible. A shell can use it as a cheap first check before `hitPlan`, or to
 * size a native hit region.
 */
export function planBounds(plan: MotePlan, padPx: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const d of plan.dots) {
    if (d.alpha < HIT_MIN_ALPHA) continue;
    x0 = Math.min(x0, d.x - d.r);
    y0 = Math.min(y0, d.y - d.r);
    x1 = Math.max(x1, d.x + d.r);
    y1 = Math.max(y1, d.y + d.r);
  }
  if (x0 === Infinity) return null;
  return { x: x0 - padPx, y: y0 - padPx, w: x1 - x0 + padPx * 2, h: y1 - y0 + padPx * 2 };
}
