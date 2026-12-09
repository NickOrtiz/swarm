import { unitPx, type MoteBody } from './body';

/**
 * Canvas 2D renderer for Mote. Reads body state; never mutates it.
 * Restrained palette: near-white particles, a few cyan accents, no bloom.
 */
export interface MotePalette {
  background: string;
  particle: [number, number, number];
  accent: [number, number, number];
}

export const DEFAULT_PALETTE: MotePalette = {
  background: '#11161d',
  particle: [232, 238, 244],
  accent: [94, 214, 230],
};

export function renderMote(
  ctx: CanvasRenderingContext2D,
  body: MoteBody,
  widthPx: number,
  heightPx: number,
  palette: MotePalette = DEFAULT_PALETTE,
  options: { transparent?: boolean } = {},
): void {
  if (options.transparent) ctx.clearRect(0, 0, widthPx, heightPx);
  else {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, widthPx, heightPx);
  }

  const u = unitPx(widthPx, heightPx);
  const ox = widthPx / 2;
  const oy = heightPx / 2;
  const base = Math.max(1.2, u * 0.034);
  const b = body.brightness;

  // Soft shadow on the "floor" grounds the creature without a hard outline.
  const c = body.center;
  const floorY = oy + 1.35 * u;
  const lift = Math.max(0, -c.y);
  const shadowAlpha = 0.16 * b * (1 / (1 + lift));
  const grd = ctx.createRadialGradient(ox + c.x * u, floorY, 0, ox + c.x * u, floorY, u * (1.1 - Math.min(0.4, lift * 0.3)));
  grd.addColorStop(0, `rgba(94, 214, 230, ${shadowAlpha.toFixed(3)})`);
  grd.addColorStop(1, 'rgba(94, 214, 230, 0)');
  ctx.fillStyle = grd;
  ctx.fillRect(ox + c.x * u - u * 1.2, floorY - u * 0.25, u * 2.4, u * 0.5);

  const [pr, pg, pb] = palette.particle;
  const [ar, ag, ab] = palette.accent;
  for (const p of body.particles) {
    const alpha = Math.min(1, b * p.glow);
    const [r, g, bl] = p.accent ? [ar, ag, ab] : [pr, pg, pb];
    ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(ox + p.x * u, oy + p.y * u, base * p.size, 0, Math.PI * 2);
    ctx.fill();
  }
}
