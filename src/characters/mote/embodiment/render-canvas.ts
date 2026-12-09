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
  const base = Math.max(0.9, u * 0.021);
  const b = body.brightness;

  // Ground shadow: a faint soft ellipse under the body that shrinks and fades
  // as Mote leaves the ground, so hops and jumps read as height.
  const c = body.center;
  const lift = Math.max(0, -c.y);
  const shadowAlpha = (0.09 * b) / (1 + 1.5 * lift);
  const rx = u * (0.95 - Math.min(0.35, lift * 0.25));
  ctx.save();
  ctx.translate(ox + c.x * u, oy + 1.3 * u);
  ctx.scale(1, 0.16);
  const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  grd.addColorStop(0, `rgba(${palette.particle.join(', ')}, ${shadowAlpha.toFixed(3)})`);
  grd.addColorStop(1, `rgba(${palette.particle.join(', ')}, 0)`);
  ctx.fillStyle = grd;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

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
