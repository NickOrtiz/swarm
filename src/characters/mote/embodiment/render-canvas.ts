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
  const cam = body.camera;
  const zoom = cam.zoom;
  // World → screen, with the camera centring on (and magnifying) a focus point.
  const sx = (x: number) => widthPx / 2 + (x - cam.x) * zoom * u;
  const sy = (y: number) => heightPx / 2 + (y - cam.y) * zoom * u;
  const base = Math.max(0.9, u * 0.021) * Math.sqrt(zoom);
  const b = body.brightness;

  // Ground shadow: a faint soft ellipse under the body that shrinks and fades
  // as Mote leaves the ground, so hops and jumps read as height.
  const c = body.center;
  const lift = Math.max(0, -c.y);
  const shadowAlpha = (0.09 * b) / (1 + 1.5 * lift) / zoom ** 2;
  const rx = u * zoom * (0.95 - Math.min(0.35, lift * 0.25));
  if (shadowAlpha > 0.005) {
    ctx.save();
    ctx.translate(sx(c.x), sy(1.3));
    ctx.scale(1, 0.16);
    const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grd.addColorStop(0, `rgba(${palette.particle.join(', ')}, ${shadowAlpha.toFixed(3)})`);
    grd.addColorStop(1, `rgba(${palette.particle.join(', ')}, 0)`);
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const [pr, pg, pb] = palette.particle;
  const [ar, ag, ab] = palette.accent;
  const hl = body.highlightAmount;
  for (const p of body.particles) {
    if (p.vis < 0.02 || p.id === body.highlightId || (hl > 0.02 && body.alternateIds.includes(p.id))) continue;
    const alpha = Math.min(1, b * p.glow * p.vis * p.lum);
    if (alpha < 0.01) continue;
    const [r, g, bl] = p.accent ? [ar, ag, ab] : [pr, pg, pb];
    ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx(p.x), sy(p.y), base * p.size, 0, Math.PI * 2);
    ctx.fill();
  }

  // Other available results: quieter accent dots with a slow, offset glimmer.
  if (hl > 0.02) {
    body.alternateIds.forEach((id, i) => {
      const p = body.particles[id];
      if (!p) return;
      const glim = 0.7 + 0.3 * Math.sin(body.time * 1.6 + i * 2.1);
      ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${Math.min(1, 0.75 * b * glim * hl + (1 - hl) * b * p.glow).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx(p.x), sy(p.y), base * p.size * (1 + 0.5 * hl), 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // The result dot: its own signature so it can't be mistaken for a sparkle —
  // a double "heartbeat" pulse, a ripple ring and three tiny orbiting sparks.
  const hp = body.particles[body.highlightId];
  if (hp) {
    const x = sx(hp.x);
    const y = sy(hp.y);
    const calm = body.reducedMotion;
    const t = body.time;
    const beatT = (t % 1.4) / 1.4;
    const beat = calm ? 0 : Math.exp(-(((beatT - 0.05) / 0.05) ** 2)) + 0.6 * Math.exp(-(((beatT - 0.2) / 0.05) ** 2));
    const rad = base * hp.size * (1 + 1.6 * hl) * (1 + 0.25 * beat * hl);
    if (hl > 0.02) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, rad * 5);
      halo.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${((0.3 + 0.15 * beat) * hl).toFixed(3)})`);
      halo.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, y, rad * 5, 0, Math.PI * 2);
      ctx.fill();
      if (!calm) {
        // Ripple: a thin ring expands and fades once per beat.
        ctx.lineWidth = Math.max(1, rad * 0.15);
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, ${(0.5 * (1 - beatT) * hl).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, rad * (1.4 + 3 * beatT), 0, Math.PI * 2);
        ctx.stroke();
      }
      // Orbiting sparks (slow and still-ish with reduced motion).
      const spin = t * (calm ? 0.25 : 1.8);
      for (let k = 0; k < 3; k++) {
        const ang = spin + (k * Math.PI * 2) / 3;
        const orb = rad * (2.3 + 0.25 * Math.sin(t * 2.4 + k));
        ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${(0.85 * hl).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x + Math.cos(ang) * orb, y + Math.sin(ang) * orb, Math.max(0.8, rad * 0.18), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const [r, g, bl] = hl > 0.02 || hp.accent ? [ar, ag, ab] : [pr, pg, pb];
    ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${Math.min(1, b * hp.glow * hp.vis * Math.max(hp.lum, hl)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
}
