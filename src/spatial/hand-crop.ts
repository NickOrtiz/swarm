import type { HandPoint, HandShape, Pt } from './types';

/**
 * Where to look for a hand (docs/SPATIAL.md, Touch): a square around the coarse hand the
 * pose model already found, so the hand model reads a small, detailed patch instead of the
 * whole frame. Pure geometry in display coordinates (0..1, mirrored as shown); the host
 * cuts the patch from the camera picture and maps the hand model's points back.
 */
export interface CropRect {
  /** Display coordinates (0..1 of the frame), top-left corner and size. Square in pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const HAND_CROP = {
  /** Crop side, in multiples of the wrist-to-fingertip distance (room for spread fingers and a moving hand). */
  span: 3.4,
  /** Smallest and largest crop side, as a fraction of the frame height. */
  minSide: 0.16,
  maxSide: 0.8,
  /** Centre: this far from the wrist towards the fingertip (the fingers reach past the pose model's index point). */
  centre: 0.8,
} as const;

/**
 * A pixel-square crop around a pose hand, kept inside the frame (shifted, never cut short,
 * unless it is larger than the frame). `aspect` = frame width / height.
 */
export function handCrop(hand: HandPoint, aspect: number, k = HAND_CROP): CropRect {
  // Work in units of frame height, so the square is square in pixels.
  const wx = hand.wrist.x * aspect;
  const tx = hand.tip.x * aspect;
  const reach = Math.hypot(tx - wx, hand.tip.y - hand.wrist.y);
  const side = Math.min(k.maxSide, 1, aspect, Math.max(k.minSide, reach * k.span));
  const cx = wx + (tx - wx) * k.centre;
  const cy = hand.wrist.y + (hand.tip.y - hand.wrist.y) * k.centre;
  const left = clamp(cx - side / 2, 0, aspect - side);
  const top = clamp(cy - side / 2, 0, 1 - side);
  return { x: left / aspect, y: top, w: side / aspect, h: side };
}

/** The crop in the camera's own (unmirrored) coordinates, for cutting it from the video. */
export function cropInSource(r: CropRect, mirrored: boolean): CropRect {
  return mirrored ? { ...r, x: 1 - r.x - r.w } : r;
}

/** A hand-model point in the crop (0..1 of the unmirrored patch) back to display coordinates. */
export function fromCrop(p: Pt, r: CropRect, mirrored: boolean): Pt {
  const src = cropInSource(r, mirrored);
  const x = src.x + p.x * src.w;
  return { x: mirrored ? 1 - x : x, y: r.y + p.y * r.h };
}

/** A hand shape measured in the crop, moved to display coordinates (openness doesn't depend on position). */
export function shapeFromCrop(s: HandShape, r: CropRect, mirrored: boolean): HandShape {
  return { ...s, wrist: fromCrop(s.wrist, r, mirrored), palm: fromCrop(s.palm, r, mirrored) };
}

function clamp(v: number, lo: number, hi: number): number {
  return hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
}
