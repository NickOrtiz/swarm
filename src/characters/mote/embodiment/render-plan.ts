import { unitPx, type MoteBody } from './body';

/**
 * Mote's look, decided once per frame and drawn by any renderer (Canvas 2D,
 * WebGL2). Headless: reads body state, never mutates it, and touches no DOM.
 *
 * Look (director direction, 2026-12-08): a dark vignette stage; dots in a
 * white → blue-white range with a few neon pink/green ones; a soft glow; and
 * faint graph-style links between neighbouring dots. Glow, links and colour
 * variety are tunable in the Laboratory. Cyan stays reserved for meaning
 * (the retrieval result dot), and meaning never depends on colour alone.
 *
 * Every renderer draws the plan in this order: aura, floor shadow, links,
 * dots (additive: glow then core), alternate results, the result dot.
 */
export type RGB = [number, number, number];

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

/**
 * The glow profile: alpha at fractions of the glow radius (piecewise linear).
 * Canvas bakes it into a sprite; WebGL evaluates it per pixel.
 */
export const GLOW_STOPS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0.18, 0.5],
  [0.5, 0.12],
  [1, 0],
];

/** A soft light: a radial ramp from `alpha` at the centre (or at the hole's rim) to 0 at `r`. */
export interface AuraDraw {
  x: number;
  y: number;
  r: number;
  rgb: RGB;
  alpha: number;
  /** 0..0.8 of `r` left unlit at the centre (a figure built around an absence). */
  hole: number;
}

export interface ShadowDraw {
  x: number;
  y: number;
  rx: number;
  /** Vertical squash of the ellipse (ry = rx × squash). */
  squash: number;
  rgb: RGB;
  alpha: number;
}

export interface LinkBucket {
  alpha: number;
  /** x0, y0, x1, y1 per segment. */
  segs: number[];
}

export interface DotDraw {
  x: number;
  y: number;
  r: number;
  rgb: RGB;
  alpha: number;
  /** Glow radius and alpha; glowAlpha 0 means no glow. */
  glowR: number;
  glowAlpha: number;
}

export interface DiscDraw {
  x: number;
  y: number;
  r: number;
  rgb: RGB;
  alpha: number;
}

/** The retrieval result dot's signature: heartbeat halo, ripple ring, orbiting sparks, core. */
export interface ResultDraw {
  /** Halo: accent ramp from alpha at the centre to 0 at r. */
  halo: { x: number; y: number; r: number; alpha: number } | null;
  ring: { x: number; y: number; r: number; width: number; alpha: number } | null;
  sparks: DiscDraw[];
  core: DiscDraw;
  accent: RGB;
}

/**
 * Gravitational lensing around a figure built around an absence (Void's black
 * hole). Only a GPU compositor can bend the video behind the character, so
 * renderers without one ignore it (the Canvas look is unchanged).
 *
 * Point-lens optics: a background point seen at distance d from the centre
 * comes from d − θE²/d, so light bends toward the hole, strongest near it, and
 * inside θE the far side's image appears flipped (an Einstein ring). Inside
 * the shadow no light escapes.
 */
export interface LensDraw {
  x: number;
  y: number;
  /** Radius of the unlit shadow (plan px). */
  shadow: number;
  /** Einstein radius (plan px): where a background point directly behind would appear as a ring. */
  einstein: number;
  /** 0..1: how much of the effect shows (follows the figure fading in and out). */
  amount: number;
}

/** Einstein radius as a multiple of the shadow radius (director-tunable look). */
export const LENS_EINSTEIN = 1.35;

export interface MotePlan {
  width: number;
  height: number;
  aura: AuraDraw | null;
  /** Lensing of whatever is behind the figure (GPU compositor only); null when none. */
  lens: LensDraw | null;
  shadow: ShadowDraw | null;
  links: { width: number; rgb: RGB; buckets: LinkBucket[] };
  dots: DotDraw[];
  /** The one in `dots` that is a ball now, if any. */
  ball?: DotDraw;
  alternates: DiscDraw[];
  result: ResultDraw | null;
}

export interface PlanOptions {
  /** Draw the soft floor shadow (off when composited in mid-air over video). */
  shadow?: boolean;
}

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

/**
 * The tuner needle's colour by how far off the note is: green within ±5 cents (in tune), through
 * yellow (~20) to red (45 and beyond), so you can see how close you are from across the room.
 * Meaning never rests on colour alone: the needle's position and the tick scale say the same.
 */
export const TUNER_GREEN: RGB = [96, 232, 112];
export const TUNER_YELLOW: RGB = [246, 214, 84];
export const TUNER_RED: RGB = [255, 84, 66];
export function tunerColor(cents: number): RGB {
  const off = Math.abs(cents);
  if (!Number.isFinite(off) || off >= 45) return TUNER_RED;
  if (off <= 5) return TUNER_GREEN;
  if (off <= 20) return mix(TUNER_GREEN, TUNER_YELLOW, (off - 5) / 15);
  return mix(TUNER_YELLOW, TUNER_RED, (off - 20) / 25);
}

/**
 * A tint colour as it shows on Mote's dark field: dark colours (a navy, a deep purple) are lifted
 * to a readable lightness, keeping their hue and saturation; light ones are unchanged.
 */
export function onDark(rgb: readonly number[], minLightness = 0.56): RGB {
  const [r, g, b] = [rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (l >= minLightness) return [rgb[0]!, rgb[1]!, rgb[2]!];
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let hue = 0;
  if (d !== 0) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const L = minLightness;
  const c = (1 - Math.abs(2 * L - 1)) * s;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = L - c / 2;
  const [r1, g1, b1] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

const LINK_BUCKETS = 5;
const MAX_LINKS = 3;

export function planMote(body: MoteBody, widthPx: number, heightPx: number, palette: MotePalette = DEFAULT_PALETTE, options: PlanOptions = {}): MotePlan {
  const u = body.fixedUnitPx ?? unitPx(widthPx, heightPx);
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
  let aura: AuraDraw | null = null;
  const fAmt = body.formationAmount;
  const fGlow = body.formationGlow;
  const tAmt = body.tintAmount;
  // A tint (a brand Mote is thinking about) colours the aura towards its main colour.
  const tintAura = tAmt > 0.01 ? body.tintLead : null;
  const baseAura = tintAura ? mix(palette.cool, onDark(tintAura), 0.6 * tAmt) : palette.cool;
  const auraRgb = fGlow ? mix(baseAura, fGlow, fAmt) : baseAura;
  if (look.glow > 0.01 || fAmt > 0.01) {
    // A guest's light swells with its voice.
    const fv = body.formationVoice;
    const ar0 = u * zoom * (1.6 + fAmt * (0.6 + 0.35 * fv));
    // A figure built around an absence (a black hole) leaves its centre unlit.
    const hole = Math.min(0.8, ((body.formationHole * u * zoom) / ar0) * fAmt);
    aura = { x: sx(c.x), y: sy(c.y), r: ar0, rgb: auraRgb, alpha: round3((0.07 * look.glow + fAmt * (0.16 + 0.3 * fv)) * b * body.presence), hole: hole > 0.01 ? hole : 0 };
  }

  // Lensing: a figure with an unlit centre bends the light behind it.
  let lens: LensDraw | null = null;
  const holeR = body.formationHole * u * zoom;
  if (holeR > 0 && fAmt > 0.01) {
    lens = { x: sx(c.x), y: sy(c.y), shadow: holeR, einstein: holeR * LENS_EINSTEIN, amount: round3(Math.min(1, fAmt) * b) };
  }

  // Ground shadow: a faint soft ellipse under the body that shrinks and fades
  // as Mote leaves the ground, so hops and jumps read as height.
  let shadow: ShadowDraw | null = null;
  const lift = Math.max(0, -c.y);
  const shadowAlpha = (0.09 * b * body.presence) / (1 + 1.5 * lift) / zoom ** 2;
  if (shadowAlpha > 0.005 && options.shadow !== false) {
    shadow = { x: sx(c.x), y: sy(1.3), rx: u * zoom * (0.95 - Math.min(0.35, lift * 0.25)), squash: 0.16, rgb: palette.cool, alpha: round3(shadowAlpha) };
  }

  const parts = body.particles;
  const n = parts.length;

  // Links: faint lines between near neighbours (graph-style), at most a few per dot.
  // They quiet down while the dots form a sign so lettering stays readable.
  const buckets: LinkBucket[] = [];
  const linkStrength = look.links * (1 - 0.75 * body.figureAmount) * b * body.presence;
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
    const raw: number[][] = Array.from({ length: LINK_BUCKETS }, () => []);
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
            // A wave of thought passing through lights the links it crosses.
            const strength = (1 - d / D) ** 1.5 * Math.min(p.vis * p.fade, q.vis * q.fade) * (1 + 1.6 * Math.max(p.spark, q.spark));
            const bucket = Math.min(LINK_BUCKETS - 1, Math.floor(strength * LINK_BUCKETS));
            raw[bucket]!.push(sx(p.x), sy(p.y), sx(q.x), sy(q.y));
            degree[i]!++;
            degree[j]!++;
            if (degree[i]! >= MAX_LINKS) break;
          }
        }
      }
    }
    for (let k = 0; k < LINK_BUCKETS; k++) {
      const segs = raw[k]!;
      if (segs.length) buckets.push({ alpha: round3((0.3 + (0.7 * (k + 0.5)) / LINK_BUCKETS) * 0.75 * linkStrength), segs });
    }
  }

  // A 3D object's own lines (a brain's folds): steady ridges that turn with it, bright on the
  // near side and faint behind, so the shape reads as solid and graphic.
  const objAmt = body.object3DAmount;
  if (objAmt > 0.01 && b > 0.01) {
    const raw: number[][] = Array.from({ length: LINK_BUCKETS }, () => []);
    for (const [i, j] of body.object3DEdges()) {
      const p = parts[i];
      const q = parts[j];
      if (!p || !q || stretched(p, q)) continue;
      const near = Math.max(-1, Math.min(1, (p.depth + q.depth) / 2));
      const strength = objAmt * Math.min(p.vis, q.vis) * (0.25 + 0.75 * ((near + 1) / 2) ** 1.5);
      const k = Math.min(LINK_BUCKETS - 1, Math.floor(strength * LINK_BUCKETS));
      raw[k]!.push(sx(p.x), sy(p.y), sx(q.x), sy(q.y));
    }
    for (let k = 0; k < LINK_BUCKETS; k++) {
      if (raw[k]!.length) buckets.push({ alpha: round3(((k + 0.5) / LINK_BUCKETS) * (body.object3DDetail ? 0.45 : 0.85) * b), segs: raw[k]! });
    }
    // The outline of smooth sides (a mug's walls), as the object turns: steady lines as bright as
    // the beaded edges (they carry no beads, so they aren't dimmed for them).
    const outline = body.object3DOutline();
    if (outline.length) {
      const segs: number[] = [];
      for (const o of outline) segs.push(sx(o.x1), sy(o.y1), sx(o.x2), sy(o.y2));
      buckets.push({ alpha: round3(0.8 * objAmt * b), segs });
    }
  }

  // Feelers reaching out stay tethered to the body by a faint line, so they read as Mote
  // reaching, not as stray dots.
  const reach = body.reachAmount;
  if (reach > 0.02) {
    const feelers = body.reaching;
    const tether: number[] = [];
    for (const id of feelers) {
      const f = parts[id];
      if (!f) continue;
      let best: (typeof parts)[number] | null = null;
      let bd = Infinity;
      for (const q of parts) {
        if (feelers.includes(q.id) || q.vis < 0.3) continue;
        const d = Math.hypot(q.x - f.x, q.y - f.y);
        if (d < bd) {
          bd = d;
          best = q;
        }
      }
      if (best) tether.push(sx(best.x), sy(best.y), sx(f.x), sy(f.y));
    }
    if (tether.length) buckets.push({ alpha: round3(0.35 * reach * b), segs: tether });
  }

  // Constellation: the dot holding the answer joined to the other matches (or, alone, to its
  // nearest neighbours) by brighter links: the pieces of an answer, connected inside Mote.
  const hlAmt = body.highlightAmount;
  const hd = parts[body.highlightId];
  if (hd && hlAmt > 0.02) {
    const others = body.alternateIds.map((id) => parts[id]).filter((q): q is NonNullable<typeof q> => !!q);
    const ends =
      others.length > 0
        ? others
        : parts
            .filter((q) => q.id !== hd.id && q.vis > 0.3)
            .sort((a, z) => Math.hypot(a.x - hd.x, a.y - hd.y) - Math.hypot(z.x - hd.x, z.y - hd.y) || a.id - z.id)
            .slice(0, 3);
    const segs: number[] = [];
    for (const q of ends) segs.push(sx(hd.x), sy(hd.y), sx(q.x), sy(q.y));
    for (let i = 1; i < others.length; i++) segs.push(sx(others[i - 1]!.x), sy(others[i - 1]!.y), sx(others[i]!.x), sy(others[i]!.y));
    if (segs.length) buckets.push({ alpha: round3(Math.min(1, 0.6 * hlAmt * b)), segs });
  }

  // Dots: additive glow, then a crisp core.
  const dots: DotDraw[] = [];
  let ball: DotDraw | undefined;
  const hl = body.highlightAmount;
  const ballId = body.ballParticle >= 0 ? body.ballParticle : body.needleParticle;
  const tuner = body.tunerReading;
  const needleId = tuner ? body.needleParticle : -1;
  const needleRgb = tuner ? tunerColor(tuner.cents) : null;
  // Finders: in the accent colour and a little larger, so you can follow them as they search.
  const findAmt = Math.round(body.findersAmount * 10) / 10;
  const finding = findAmt > 0 ? new Set(body.finding) : null;
  // A saved note being filed into the brain: its dot glows in the accent colour as it travels.
  const filed = body.filingDot;
  const fileAmt = filed ? Math.round(filed.amount * 10) / 10 : 0;
  // The nest: mostly the cool tone, so it reads as something the body lies in.
  const nestAmt = Math.round(body.nestAmount * 10) / 10;
  const nest = nestAmt > 0 ? body.nestDots : null;
  for (const p of parts) {
    if (p.vis < 0.02 || p.id === body.highlightId || (hl > 0.02 && body.alternateIds.includes(p.id))) continue;
    let alpha = Math.min(1, b * p.glow * p.vis * p.lum * p.fade);
    if (alpha < 0.01) continue;
    const ti = toneIndex(p.id, look.colors);
    const guestRgb = fAmt > 0.01 ? body.formationColor(p.id) : null;
    // Quantized blend so the canvas glow-sprite cache stays small during the crossfade.
    const isNeedle = p.id === needleId && needleRgb !== null;
    // A mark's own colour wins over the tint for the dots that form it.
    const tintRgb = tAmt > 0.01 || body.markAmount > 0.01 ? (body.markColor(p.id) ?? body.tintColor(p.id)) : null;
    // Quantized like the guest blend, so the canvas glow-sprite cache stays small.
    // The tint spreads outward from the dot holding the answer, so each dot has its own amount.
    const tk = Math.round(Math.max(body.tintAmountOf(p.id), body.markAmount) * 10) / 10;
    const plain = nest?.has(p.id) ? mix(tones[ti]!, palette.cool, 0.8 * nestAmt) : tones[ti]!;
    const own = tintRgb ? mix(plain, onDark(tintRgb), tk) : plain;
    const finder = finding?.has(p.id) ?? false;
    const base_ = isNeedle ? needleRgb : guestRgb ? mix(own, guestRgb, Math.round(fAmt * 10) / 10) : own;
    const filing = fileAmt > 0 && p.id === filed!.id;
    const rgb = finder ? mix(base_, palette.accent, findAmt) : filing ? mix(base_, palette.accent, fileAmt) : base_;
    // The needle glows in its own colour, like the neon dots.
    const neon = ti >= COOL_STEPS || isNeedle;
    // Depth cue for the turning ball: near dots a bit larger and brighter, far ones smaller and dimmer.
    const near = Math.max(-1, Math.min(1, p.depth));
    // The catch ball is one of Mote's own dots, drawn bigger so it reads as a ball.
    const r = base * p.size * (1 + 0.22 * near) * (p.id === ballId ? (isNeedle ? 2.4 : 1 + 3 * body.ballAmount) : 1) * (finder ? 1 + 1.1 * findAmt : 1) * (filing ? 1 + 1.6 * fileAmt : 1);
    alpha *= 0.72 + (0.28 * (near + 1)) / 2;
    const glowOn = look.glow > 0.01;
    dots.push({
      x: sx(p.x),
      y: sy(p.y),
      r,
      rgb,
      alpha: round3(alpha),
      glowR: glowOn ? r * (3.5 + 4 * look.glow) * (neon ? 1.3 : 1) : 0,
      glowAlpha: glowOn ? Math.min(1, alpha * (neon ? 0.6 : 0.36) * look.glow) : 0,
    });
    if (p.id === ballId && !isNeedle) ball = dots[dots.length - 1];
  }

  // Other available results: quieter accent dots with a slow, offset glimmer.
  const alternates: DiscDraw[] = [];
  if (hl > 0.02) {
    body.alternateIds.forEach((id, i) => {
      const p = body.particles[id];
      if (!p) return;
      const glim = 0.7 + 0.3 * Math.sin(body.time * 1.6 + i * 2.1);
      alternates.push({ x: sx(p.x), y: sy(p.y), r: base * p.size * (1 + 0.5 * hl), rgb: palette.accent, alpha: round3(Math.min(1, 0.75 * b * glim * hl + (1 - hl) * b * p.glow)) });
    });
  }

  // The result dot: its own signature so it can't be mistaken for a sparkle —
  // a double "heartbeat" pulse, a ripple ring and three tiny orbiting sparks.
  let result: ResultDraw | null = null;
  const hp = body.particles[body.highlightId];
  if (hp) {
    const x = sx(hp.x);
    const y = sy(hp.y);
    const calm = body.reducedMotion;
    const t = body.time;
    const beatT = (t % 1.4) / 1.4;
    const beat = calm ? 0 : Math.exp(-(((beatT - 0.05) / 0.05) ** 2)) + 0.6 * Math.exp(-(((beatT - 0.2) / 0.05) ** 2));
    const rad = base * hp.size * (1 + 1.6 * hl) * (1 + 0.25 * beat * hl);
    const accent = palette.accent;
    let halo: ResultDraw['halo'] = null;
    let ring: ResultDraw['ring'] = null;
    const sparks: DiscDraw[] = [];
    if (hl > 0.02) {
      halo = { x, y, r: rad * 5, alpha: round3((0.3 + 0.15 * beat) * hl) };
      // Ripple: a thin ring expands and fades once per beat.
      if (!calm) ring = { x, y, r: rad * (1.4 + 3 * beatT), width: Math.max(1, rad * 0.15), alpha: round3(0.5 * (1 - beatT) * hl) };
      // Orbiting sparks (slow and still-ish with reduced motion).
      const spin = t * (calm ? 0.25 : 1.8);
      for (let k = 0; k < 3; k++) {
        const ang = spin + (k * Math.PI * 2) / 3;
        const orb = rad * (2.3 + 0.25 * Math.sin(t * 2.4 + k));
        sparks.push({ x: x + Math.cos(ang) * orb, y: y + Math.sin(ang) * orb, r: Math.max(0.8, rad * 0.18), rgb: accent, alpha: round3(0.85 * hl) });
      }
    }
    const coreRgb = hl > 0.02 ? accent : tones[toneIndex(hp.id, look.colors)]!;
    result = { halo, ring, sparks, core: { x, y, r: rad, rgb: coreRgb, alpha: round3(Math.min(1, b * hp.glow * hp.vis * Math.max(hp.lum, hl))) }, accent };
  }

  if (objAmt > 0.01 && b > 0.01 && body.object3DDetail) objectDetail(body, objAmt * b, base, palette, sx, sy, dots);
  return { width: widthPx, height: heightPx, aura, lens, shadow, links: { width: Math.max(1, base * 0.6), rgb: palette.cool, buckets }, dots, ...(ball ? { ball } : {}), alternates, result };
}

/** Alpha to 3 decimals: what the Canvas renderer has always drawn (rgba strings). */
function round3(a: number): number {
  return Math.round(a * 1000) / 1000;
}

function mix(a: readonly number[], b: readonly number[], t: number): RGB {
  return [Math.round(a[0]! + (b[0]! - a[0]!) * t), Math.round(a[1]! + (b[1]! - a[1]!) * t), Math.round(a[2]! + (b[2]! - a[2]!) * t)] as RGB;
}

/**
 * A fold line whose dot has been pulled off the object (a finder hopping, the answer drawn to the
 * centre) would stretch across it as a long chord: those aren't folds, so they aren't drawn.
 */
function stretched(p: { x: number; y: number }, q: { x: number; y: number }): boolean {
  return Math.hypot(p.x - q.x, p.y - q.y) > 0.6;
}

// ── a 3D object's detail layer (prototype, director preview) ──
// Light drawn on the object's own lines, not extra particles: Mote's dots stay the same dots.

/** Beads per line, the pulses that may be travelling at once, and their timing (seconds). */
const BEADS_PER_EDGE = 2;
const PULSES = 2;
const PULSE_CYCLE = 4.2;
const PULSE_TRAVEL = 2;
const PULSE_HOP = 0.16;

function hashU(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * Small, faint beads of light along each line (finer detail than the dots alone can give), and
 * now and then a spark that runs along the lines like a signal. Deterministic from the body's
 * clock, so tests and recordings repeat. Near side brighter; restrained, not glittery.
 */
function objectDetail(
  body: MoteBody,
  amount: number,
  base: number,
  palette: MotePalette,
  sx: (x: number) => number,
  sy: (y: number) => number,
  dots: DotDraw[],
): void {
  const parts = body.particles;
  const edges = body.object3DEdges();
  if (!edges.length) return;
  const near01 = (d: number) => (Math.max(-1, Math.min(1, d)) + 1) / 2;
  const bead = mix(palette.cool, [255, 255, 255], 0.3);
  for (const [i, j] of edges) {
    const p = parts[i]!;
    const q = parts[j]!;
    const vis = Math.min(p.vis, q.vis);
    if (vis < 0.3 || stretched(p, q)) continue;
    for (let k = 1; k <= BEADS_PER_EDGE; k++) {
      const t = k / (BEADS_PER_EDGE + 1);
      const nr = near01(p.depth + (q.depth - p.depth) * t);
      const r = base * 0.55 * (0.7 + 0.5 * nr);
      const alpha = round3(amount * vis * (0.15 + 0.5 * nr ** 1.5));
      dots.push({ x: sx(p.x + (q.x - p.x) * t), y: sy(p.y + (q.y - p.y) * t), r, rgb: bead, alpha, glowR: r * 3, glowAlpha: round3(alpha * 0.35) });
    }
  }
  // Pulses: each walks the lines from a start dot, one hop per PULSE_HOP, for part of its cycle.
  const adj = new Map<number, number[]>();
  for (const [i, j] of edges) {
    if (stretched(parts[i]!, parts[j]!)) continue;
    (adj.get(i) ?? adj.set(i, []).get(i)!).push(j);
    (adj.get(j) ?? adj.set(j, []).get(j)!).push(i);
  }
  const nodes = [...adj.keys()];
  const at = (k: number, cycle: number, s: number): { x: number; y: number; depth: number } | null => {
    // Where pulse k is, s seconds into its run: walk hop by hop, never straight back.
    let prev = -1;
    let cur = nodes[Math.floor(hashU(k * 7919 + 1, cycle) * nodes.length)]!;
    const hops = Math.floor(s / PULSE_HOP);
    for (let h = 0; h < hops; h++) {
      const opts = (adj.get(cur) ?? []).filter((n) => n !== prev);
      const list = opts.length ? opts : (adj.get(cur) ?? []);
      if (!list.length) return null;
      prev = cur;
      cur = list[Math.floor(hashU(cycle * 131 + k, h + 17) * list.length)]!;
    }
    const opts = (adj.get(cur) ?? []).filter((n) => n !== prev);
    const list = opts.length ? opts : (adj.get(cur) ?? []);
    const a = parts[cur]!;
    if (!list.length) return { x: a.x, y: a.y, depth: a.depth };
    const b2 = parts[list[Math.floor(hashU(cycle * 131 + k, hops + 17) * list.length)]!]!;
    const f = (s % PULSE_HOP) / PULSE_HOP;
    return { x: a.x + (b2.x - a.x) * f, y: a.y + (b2.y - a.y) * f, depth: a.depth + (b2.depth - a.depth) * f };
  };
  const spark = mix(palette.accent, [255, 255, 255], 0.35);
  // While finders search through it, thoughts fire: more pulses, none skipped. Otherwise quiet.
  const busy = body.object3DBusy;
  const lanes = PULSES + Math.round(3 * busy);
  for (let k = 0; k < lanes; k++) {
    const t = body.time + (k * PULSE_CYCLE) / lanes;
    const cycle = Math.floor(t / PULSE_CYCLE);
    const s = t - cycle * PULSE_CYCLE;
    if (s > PULSE_TRAVEL || hashU(k + 101, cycle) < 0.35 * (1 - busy)) continue; // occasional, not constant
    const life = Math.sin((Math.PI * s) / PULSE_TRAVEL); // fades in and out along its run
    // The head and a short fading tail.
    for (let tail = 0; tail < 6; tail++) {
      const s2 = s - tail * 0.04;
      if (s2 < 0) break;
      const pos = at(k, cycle, s2);
      if (!pos) break;
      const nr = near01(pos.depth);
      const fall = 1 - tail / 6;
      const r = base * (tail ? 0.9 : 1.5) * (0.8 + 0.4 * nr) * fall ** 0.5;
      const alpha = round3(Math.min(1, amount * Math.min(1, 1.6 * life) * fall * (0.45 + 0.55 * nr)));
      dots.push({ x: sx(pos.x), y: sy(pos.y), r, rgb: spark, alpha, glowR: r * 6, glowAlpha: round3(alpha * 0.7) });
    }
  }
}
