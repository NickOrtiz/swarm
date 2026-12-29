import type { SpatialPose } from '../spatial';

/**
 * Stage compositing (Canvas 2D): the camera picture, then the character,
 * then the person cut out on top whenever the character is behind them.
 *
 *   video → [dark backing] → character → person cut-out × behind
 *
 * The character is drawn by its own embodiment into `charLayer` (transparent,
 * square, centred on the character); this module only places and scales it.
 */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the character touches something: frame coordinates, and how strongly (0..1). */
export interface Contact {
  x: number;
  y: number;
  amount: number;
}
/** The shadow's half-width in character diameters, its height over its width, and its darkness. */
export const CONTACT_SHADOW = { width: 0.42, flat: 0.3, dark: 0.42 } as const;

/** Fit a video of size vw × vh inside the surface (letterboxed), so OBS gets the whole picture. */
export function fitFrame(sw: number, sh: number, vw: number, vh: number): Frame {
  const k = Math.min(sw / vw, sh / vh);
  const w = vw * k;
  const h = vh * k;
  return { x: (sw - w) / 2, y: (sh - h) / 2, w, h };
}

export class Compositor {
  private readonly person = document.createElement('canvas');
  private readonly pctx = this.person.getContext('2d')!;
  private readonly maskCanvas = document.createElement('canvas');
  private readonly mctx = this.maskCanvas.getContext('2d')!;
  private hasMask = false;
  backing = true;
  /** A soft shadow on what the character sits on (frame coordinates), or null. */
  contact: Contact | null = null;

  /** Latest person mask (alpha), in camera orientation. */
  setMask(mask: ImageData | null): void {
    if (!mask) return;
    if (this.maskCanvas.width !== mask.width || this.maskCanvas.height !== mask.height) {
      this.maskCanvas.width = mask.width;
      this.maskCanvas.height = mask.height;
    }
    this.mctx.putImageData(mask, 0, 0);
    this.hasMask = true;
  }

  clearMask(): void {
    this.hasMask = false;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    sw: number,
    sh: number,
    video: HTMLVideoElement | null,
    mirrored: boolean,
    pose: SpatialPose,
    charLayer: HTMLCanvasElement,
    /** Character diameter in charLayer pixels (from its embodiment's units). */
    charDiameterPx: number,
  ): Frame {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, sw, sh);
    const vw = video?.videoWidth || 16;
    const vh = video?.videoHeight || 9;
    const f = fitFrame(sw, sh, vw, vh);
    if (video && video.videoWidth) drawMirrored(ctx, video, f, mirrored);

    const cx = f.x + pose.x * f.w;
    const cy = f.y + pose.y * f.h;
    const dPx = pose.size * f.w;
    // A soft dark backing so pale dots stay visible against a bright room.
    if (this.backing) {
      const r = dPx * 1.1;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, 'rgba(4, 8, 18, 0.42)');
      g.addColorStop(0.55, 'rgba(4, 8, 18, 0.22)');
      g.addColorStop(1, 'rgba(4, 8, 18, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    const c = this.contact;
    if (c && c.amount > 0) {
      const r = dPx * CONTACT_SHADOW.width;
      ctx.save();
      ctx.translate(f.x + c.x * f.w, f.y + c.y * f.h);
      ctx.scale(1, CONTACT_SHADOW.flat);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      const a = CONTACT_SHADOW.dark * Math.min(1, c.amount);
      g.addColorStop(0, `rgba(4, 8, 18, ${a})`);
      g.addColorStop(0.5, `rgba(4, 8, 18, ${a * 0.5})`);
      g.addColorStop(1, 'rgba(4, 8, 18, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }
    const k = dPx / charDiameterPx;
    const side = charLayer.width * k;
    ctx.drawImage(charLayer, cx - side / 2, cy - side / 2, side, side);

    // Behind the person: put the person back on top, cut out by the mask.
    if (pose.behind > 0.01 && video && video.videoWidth && this.hasMask) {
      const w = Math.round(f.w);
      const h = Math.round(f.h);
      if (this.person.width !== w || this.person.height !== h) {
        this.person.width = w;
        this.person.height = h;
      }
      const p = this.pctx;
      p.globalCompositeOperation = 'source-over';
      p.clearRect(0, 0, w, h);
      drawMirrored(p, video, { x: 0, y: 0, w, h }, mirrored);
      p.globalCompositeOperation = 'destination-in';
      drawMirrored(p, this.maskCanvas, { x: 0, y: 0, w, h }, mirrored);
      p.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.globalAlpha = Math.min(1, pose.behind);
      ctx.drawImage(this.person, f.x, f.y, f.w, f.h);
      ctx.restore();
    }
    return f;
  }
}

function drawMirrored(ctx: CanvasRenderingContext2D, src: CanvasImageSource, f: Frame, mirrored: boolean): void {
  if (!mirrored) {
    ctx.drawImage(src, f.x, f.y, f.w, f.h);
    return;
  }
  ctx.save();
  ctx.translate(f.x + f.w, f.y);
  ctx.scale(-1, 1);
  ctx.drawImage(src, 0, 0, f.w, f.h);
  ctx.restore();
}
