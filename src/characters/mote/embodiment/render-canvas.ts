import { unitPx, type MoteBody } from './body';

/**
 * Canvas 2D renderer for Mote. Reads body state; never mutates it.
 *
 * Look (director direction, 2026-12-08): a dark vignette stage; dots in a
 * white → blue-white range with a few neon pink/green ones; a soft glow; and
 * faint graph-style links between neighbouring dots. Glow, links and colour
 * variety are tunable in the Laboratory. Cyan stays reserved for meaning
 * (the retrieval result dot), and meaning never depends on colour alone.
 */
type RGB = [number, number, number];

export interface MotePalette {
  /** Vignette edge colour (also the page background). */
  background: string;
  /** Vignette centre colour. */
  backgroundCenter: string;
  particle: RGB;
  /** Blue-white end of the main range. */
  cool: RGB;
  neonPink: RGB;
  neonGreen: RGB;
  /** Semantic accent (retrieval result). */
  accent: RGB;
}

export const DEFAULT_PALETTE: MotePalette = {
  // Brand palette (Mote visual identity): Midnight Field, Deep Atmosphere,
  // Soft Light, Halo Blue, Accent Orchid, Signal Mint.
  background: '#080d19',
  backgroundCenter: '#111823',
  particle: [232, 242, 253],
  cool: [155, 201, 255],
  neonPink: [233, 163, 221],
  neonGreen: [115, 234, 197],
  accent: [115, 234, 197],
};

const COOL_STEPS = 6;

/** Stable per-dot colour index: 0..COOL_STEPS-1 along white→blue-white, then pink, then green. */
function toneIndex(id: number, variety: number): number {
  const a = hash(id, 0x9e3779b1);
  const neon = 0.1 * variety; // ≤ 10% of dots at full variety
  if (a < neon / 2) return COOL_STEPS;
  if (a < neon) return COOL_STEPS + 1;
  const t = Math.min(1, hash(id, 0x85ebca6b) ** 1.4 * variety * 1.8);
  return Math.round(t * (COOL_STEPS - 1));
}

function hash(n: number, salt: number): number {
  let h = Math.imul(n ^ salt, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x165667b1);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function toneColors(pal: MotePalette): RGB[] {
  const out: RGB[] = [];
  for (let i = 0; i < COOL_STEPS; i++) {
    const t = i / (COOL_STEPS - 1);
    out.push(pal.particle.map((c, k) => Math.round(c + (pal.cool[k]! - c) * t)) as RGB);
  }
  out.push(pal.neonPink, pal.neonGreen);
  return out;
}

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
  grd.addColorStop(0, `rgba(${key}, 1)`);
  grd.addColorStop(0.18, `rgba(${key}, 0.5)`);
  grd.addColorStop(0.5, `rgba(${key}, 0.12)`);
  grd.addColorStop(1, `rgba(${key}, 0)`);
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

const LINK_BUCKETS = 5;
const MAX_LINKS = 3;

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

  const u = unitPx(widthPx, heightPx);
  const cam = body.camera;
  const zoom = cam.zoom;
  // World → screen, with the camera centring on (and magnifying) a focus point.
  const sx = (x: number) => widthPx / 2 + (x - cam.x) * zoom * u;
  const sy = (y: number) => heightPx / 2 + (y - cam.y) * zoom * u;
  const base = Math.max(0.9, u * 0.021) * Math.sqrt(zoom);
  const b = body.brightness;
  const look = body.look;
  const tones = toneColors(palette);
  const c = body.center;

  // Aura: a faint cool light behind the body that follows it (a guest's own light while one fronts).
  const fAmt = body.formationAmount;
  const fGlow = body.formationGlow;
  const auraRgb = fGlow ? mix(palette.cool, fGlow, fAmt) : palette.cool;
  if (look.glow > 0.01 || fAmt > 0.01) {
    // A guest's light swells with its voice.
    const fv = body.formationVoice;
    const ar0 = u * zoom * (1.6 + fAmt * (0.6 + 0.35 * fv));
    const aura = ctx.createRadialGradient(sx(c.x), sy(c.y), 0, sx(c.x), sy(c.y), ar0);
    const auraA = `rgba(${auraRgb.join(', ')}, ${((0.07 * look.glow + fAmt * (0.16 + 0.3 * fv)) * b).toFixed(3)})`;
    // A figure built around an absence (a black hole) leaves its centre unlit.
    const hole = Math.min(0.8, ((body.formationHole * u * zoom) / ar0) * fAmt);
    if (hole > 0.01) {
      aura.addColorStop(0, `rgba(${auraRgb.join(', ')}, 0)`);
      aura.addColorStop(hole, `rgba(${auraRgb.join(', ')}, 0)`);
      aura.addColorStop(Math.min(0.95, hole * 1.25), auraA);
    } else aura.addColorStop(0, auraA);
    aura.addColorStop(1, `rgba(${auraRgb.join(', ')}, 0)`);
    ctx.fillStyle = aura;
    ctx.fillRect(sx(c.x) - ar0, sy(c.y) - ar0, ar0 * 2, ar0 * 2);
  }

  // Ground shadow: a faint soft ellipse under the body that shrinks and fades
  // as Mote leaves the ground, so hops and jumps read as height.
  const lift = Math.max(0, -c.y);
  const shadowAlpha = (0.09 * b) / (1 + 1.5 * lift) / zoom ** 2;
  const rx = u * zoom * (0.95 - Math.min(0.35, lift * 0.25));
  if (shadowAlpha > 0.005 && options.shadow !== false) {
    ctx.save();
    ctx.translate(sx(c.x), sy(1.3));
    ctx.scale(1, 0.16);
    const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grd.addColorStop(0, `rgba(${palette.cool.join(', ')}, ${shadowAlpha.toFixed(3)})`);
    grd.addColorStop(1, `rgba(${palette.cool.join(', ')}, 0)`);
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const parts = body.particles;
  const n = parts.length;

  // Links: faint lines between near neighbours (graph-style), at most a few per dot.
  // They quiet down while the dots form a sign so lettering stays readable.
  const linkStrength = look.links * (1 - 0.75 * body.figureAmount) * b;
  if (linkStrength > 0.01 && n > 1) {
    const D = 1.7 * Math.sqrt(Math.PI / n);
    const grid = new Map<number, number[]>();
    const cell = (x: number, y: number) => (Math.floor(x / D) + 1024) * 4096 + (Math.floor(y / D) + 1024);
    for (let i = 0; i < n; i++) {
      const p = parts[i]!;
      if (p.vis < 0.3) continue;
      const k = cell(p.x, p.y);
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    }
    const degree = new Uint8Array(n);
    const buckets: number[][] = Array.from({ length: LINK_BUCKETS }, () => []);
    for (let i = 0; i < n; i++) {
      const p = parts[i]!;
      if (p.vis < 0.3 || degree[i]! >= MAX_LINKS) continue;
      const cx = Math.floor(p.x / D);
      const cy = Math.floor(p.y / D);
      for (let gx = cx - 1; gx <= cx + 1 && degree[i]! < MAX_LINKS; gx++) {
        for (let gy = cy - 1; gy <= cy + 1 && degree[i]! < MAX_LINKS; gy++) {
          const list = grid.get((gx + 1024) * 4096 + (gy + 1024));
          if (!list) continue;
          for (const j of list) {
            if (j <= i || degree[j]! >= MAX_LINKS) continue;
            const q = parts[j]!;
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d >= D) continue;
            const strength = (1 - d / D) ** 1.5 * Math.min(p.vis * p.fade, q.vis * q.fade);
            const bucket = Math.min(LINK_BUCKETS - 1, Math.floor(strength * LINK_BUCKETS));
            buckets[bucket]!.push(sx(p.x), sy(p.y), sx(q.x), sy(q.y));
            degree[i]!++;
            degree[j]!++;
            if (degree[i]! >= MAX_LINKS) break;
          }
        }
      }
    }
    ctx.lineWidth = Math.max(1, base * 0.6);
    for (let k = 0; k < LINK_BUCKETS; k++) {
      const segs = buckets[k]!;
      if (!segs.length) continue;
      const alpha = (0.3 + (0.7 * (k + 0.5)) / LINK_BUCKETS) * 0.75 * linkStrength;
      ctx.strokeStyle = `rgba(${palette.cool.join(', ')}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      for (let s = 0; s < segs.length; s += 4) {
        ctx.moveTo(segs[s]!, segs[s + 1]!);
        ctx.lineTo(segs[s + 2]!, segs[s + 3]!);
      }
      ctx.stroke();
    }
  }

  // Dots: additive glow sprite, then a crisp core.
  const [ar, ag, ab] = palette.accent;
  const hl = body.highlightAmount;
  const ballId = body.ballParticle >= 0 ? body.ballParticle : body.needleParticle;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of parts) {
    if (p.vis < 0.02 || p.id === body.highlightId || (hl > 0.02 && body.alternateIds.includes(p.id))) continue;
    let alpha = Math.min(1, b * p.glow * p.vis * p.lum * p.fade);
    if (alpha < 0.01) continue;
    const ti = toneIndex(p.id, look.colors);
    const guestRgb = fAmt > 0.01 ? body.formationColor(p.id) : null;
    // Quantized blend so the glow-sprite cache stays small during the crossfade.
    const rgb = guestRgb ? mix(tones[ti]!, guestRgb, Math.round(fAmt * 10) / 10) : tones[ti]!;
    const neon = ti >= COOL_STEPS;
    const x = sx(p.x);
    const y = sy(p.y);
    // Depth cue for the turning ball: near dots a bit larger and brighter, far ones smaller and dimmer.
    const near = Math.max(-1, Math.min(1, p.depth));
    // The catch ball is one of Mote's own dots, drawn bigger so it reads as a ball.
    const r = base * p.size * (1 + 0.22 * near) * (p.id === ballId ? 2.4 : 1);
    alpha *= 0.72 + (0.28 * (near + 1)) / 2;
    if (look.glow > 0.01) {
      const sprite = glowSprite(rgb);
      if (sprite) {
        const gr = r * (3.5 + 4 * look.glow) * (neon ? 1.3 : 1);
        ctx.globalAlpha = Math.min(1, alpha * (neon ? 0.6 : 0.36) * look.glow);
        ctx.drawImage(sprite, x - gr, y - gr, gr * 2, gr * 2);
        ctx.globalAlpha = 1;
      }
    }
    ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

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
    const [r, g, bl] = hl > 0.02 ? [ar, ag, ab] : tones[toneIndex(hp.id, look.colors)]!;
    ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${Math.min(1, b * hp.glow * hp.vis * Math.max(hp.lum, hl)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
}

function mix(a: readonly number[], b: readonly number[], t: number): RGB {
  return [Math.round(a[0]! + (b[0]! - a[0]!) * t), Math.round(a[1]! + (b[1]! - a[1]!) * t), Math.round(a[2]! + (b[2]! - a[2]!) * t)] as RGB;
}
