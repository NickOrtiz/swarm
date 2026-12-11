import type { PersonOccupancy, Pt } from '../spatial';

/** A person mask as perception hands it over: alpha in [0, 255], camera (unmirrored) orientation. */
export interface MaskPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Alpha above this counts as "the person is here" (the mask's soft edge is below it). */
const PERSON_ALPHA = 77;
const GRID = 9;

/**
 * Where the person is, read from the mask: does a disc (display coordinates, r in frame
 * widths) touch them? Samples a grid inside the disc. `aspect` is the frame's width / height.
 */
export function maskOccupancy(mask: MaskPixels, mirrored: boolean, aspect: number): PersonOccupancy {
  return {
    touches(c: Pt, r: number): boolean {
      for (let i = 0; i < GRID; i++) {
        for (let j = 0; j < GRID; j++) {
          const u = (i / (GRID - 1)) * 2 - 1;
          const v = (j / (GRID - 1)) * 2 - 1;
          if (u * u + v * v > 1) continue;
          const dx = c.x + u * r;
          const dy = c.y + v * r * aspect;
          if (dx < 0 || dx > 1 || dy < 0 || dy > 1) continue;
          const mx = Math.min(mask.width - 1, Math.floor((mirrored ? 1 - dx : dx) * mask.width));
          const my = Math.min(mask.height - 1, Math.floor(dy * mask.height));
          if (mask.data[(my * mask.width + mx) * 4 + 3]! > PERSON_ALPHA) return true;
        }
      }
      return false;
    },
  };
}
