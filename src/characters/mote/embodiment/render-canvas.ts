import type { MoteBody } from './body';
import { DEFAULT_PALETTE, GLOW_STOPS, planMote, type MotePalette, type MotePlan, type RGB } from './render-plan';

export { DEFAULT_PALETTE, type MotePalette } from './render-plan';

/**
 * Canvas 2D renderer for Mote: draws the frame's plan (render-plan.ts, where
 * the look is decided). The WebGL renderer draws the same plan.
 */

/** Glow sprites: one soft radial image per colour, drawn scaled (cheap compared with gradients per dot). */
const spriteCache = new Map<string, CanvasImageSource>();
function glowSprite(rgb: RGB): CanvasImageSource | null {
  const key = rgb.join(',');
  const hit = spriteCache.get(key);
  if (hit) return hit;
  const size = 64;
  const canvas: HTMLCanvasElement | OffscreenCanvas | null =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(size, size)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: size, height: size })
        : null;
  const g = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
  if (!canvas || !g) return null;
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, a] of GLOW_STOPS) grd.addColorStop(at, `rgba(${key}, ${a})`);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  spriteCache.set(key, canvas);
  return canvas;
}

/**
 * Dithered vignette, rendered once per canvas size. Each pixel gets a little
 * triangular noise before rounding, which breaks the 8-bit steps of a dark,
 * slow gradient into an invisible grain instead of visible rings.
 */
let vignetteCache: { key: string; image: CanvasImageSource } | null = null;
function vignette(ctx: CanvasRenderingContext2D, pal: MotePalette): CanvasImageSource | null {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const key = `${w}x${h}:${pal.background}:${pal.backgroundCenter}`;
  if (vignetteCache?.key === key) return vignetteCache.image;
  if (!w || !h || typeof ctx.createImageData !== 'function') return null;
  const canvas: HTMLCanvasElement | OffscreenCanvas | null =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: w, height: h })
        : null;
  const g = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
  if (!canvas || !g) return null;
  const edge = hexRgb(pal.background);
  const mid = hexRgb(pal.backgroundCenter);
  const img = g.createImageData(w, h);
  const data = img.data;
  const cx = w / 2;
  const cy = h * 0.45;
  const reach = Math.hypot(w, h) * 0.62;
  let seed = 0x1234567;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.min(1, Math.hypot(x - cx, y - cy) / reach);
      const t = d * d * (3 - 2 * d); // smoothstep falloff: soft centre, soft edge
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const v = mid[k]! + (edge[k]! - mid[k]!) * t + (rand() + rand() - 1); // ±1 LSB triangular dither
        data[i + k] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
      data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  vignetteCache = { key, image: canvas };
  return canvas;
}

function hexRgb(hex: string): RGB {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const rgba = (rgb: readonly number[], a: number) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a.toFixed(3)})`;

export function renderMote(
  ctx: CanvasRenderingContext2D,
  body: MoteBody,
  widthPx: number,
  heightPx: number,
  palette: MotePalette = DEFAULT_PALETTE,
  options: { transparent?: boolean; /** Draw the soft floor shadow (off when composited in mid-air over video). */ shadow?: boolean } = {},
): void {
  if (options.transparent) ctx.clearRect(0, 0, widthPx, heightPx);
  else {
    // Vignette: lighter centre, near-black edges. Pre-rendered with dithering so the
    // dark gradient has no visible bands; falls back to a plain gradient if unavailable.
    const bg = vignette(ctx, palette);
    if (bg) ctx.drawImage(bg, 0, 0, widthPx, heightPx);
    else {
      const vg = ctx.createRadialGradient(widthPx / 2, heightPx * 0.45, 0, widthPx / 2, heightPx * 0.45, Math.hypot(widthPx, heightPx) * 0.62);
      vg.addColorStop(0, palette.backgroundCenter);
      vg.addColorStop(1, palette.background);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, widthPx, heightPx);
    }
  }
  drawPlan(ctx, planMote(body, widthPx, heightPx, palette, options));
}

/** Draw a plan onto a 2D context (no background). */
export function drawPlan(ctx: CanvasRenderingContext2D, plan: MotePlan): void {
  const { aura, shadow, links, dots, alternates, result } = plan;
  if (aura) {
    const g = ctx.createRadialGradient(aura.x, aura.y, 0, aura.x, aura.y, aura.r);
    const a = rgba(aura.rgb, aura.alpha);
    if (aura.hole > 0) {
      g.addColorStop(0, rgba(aura.rgb, 0));
      g.addColorStop(aura.hole, rgba(aura.rgb, 0));
      g.addColorStop(Math.min(0.95, aura.hole * 1.25), a);
    } else g.addColorStop(0, a);
    g.addColorStop(1, rgba(aura.rgb, 0));
    ctx.fillStyle = g;
    ctx.fillRect(aura.x - aura.r, aura.y - aura.r, aura.r * 2, aura.r * 2);
  }

  if (shadow) {
    ctx.save();
    ctx.translate(shadow.x, shadow.y);
    ctx.scale(1, shadow.squash);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, shadow.rx);
    g.addColorStop(0, rgba(shadow.rgb, shadow.alpha));
    g.addColorStop(1, rgba(shadow.rgb, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, shadow.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (links.buckets.length) {
    ctx.lineWidth = links.width;
    for (const k of links.buckets) {
      ctx.strokeStyle = rgba(links.rgb, k.alpha);
      ctx.beginPath();
      const s = k.segs;
      for (let i = 0; i < s.length; i += 4) {
        ctx.moveTo(s[i]!, s[i + 1]!);
        ctx.lineTo(s[i + 2]!, s[i + 3]!);
      }
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const d of dots) {
    if (d.glowAlpha > 0) {
      const sprite = glowSprite(d.rgb);
      if (sprite) {
        ctx.globalAlpha = d.glowAlpha;
        ctx.drawImage(sprite, d.x - d.glowR, d.y - d.glowR, d.glowR * 2, d.glowR * 2);
        ctx.globalAlpha = 1;
      }
    }
    disc(ctx, d.x, d.y, d.r, rgba(d.rgb, d.alpha));
  }
  ctx.restore();

  for (const d of alternates) disc(ctx, d.x, d.y, d.r, rgba(d.rgb, d.alpha));

  if (result) {
    const { halo, ring, sparks, core, accent } = result;
    if (halo) {
      const g = ctx.createRadialGradient(halo.x, halo.y, 0, halo.x, halo.y, halo.r);
      g.addColorStop(0, rgba(accent, halo.alpha));
      g.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(halo.x, halo.y, halo.r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (ring) {
      ctx.lineWidth = ring.width;
      ctx.strokeStyle = rgba(accent, ring.alpha);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const s of sparks) disc(ctx, s.x, s.y, s.r, rgba(s.rgb, s.alpha));
    disc(ctx, core.x, core.y, core.r, rgba(core.rgb, core.alpha));
  }
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
