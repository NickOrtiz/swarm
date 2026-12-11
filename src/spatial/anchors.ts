import type { PersonPose, Pt } from './types';

/**
 * Body-relative anchors derived from a pose (no hand-placed coordinates).
 * Everything scales with the person's apparent shoulder width, so it works
 * at any distance from the camera and in any room.
 */
export interface BodyAnchors {
  /** Hover points beside each shoulder, a little above and outside (screen left / right). */
  left: Pt;
  right: Pt;
  /** The head: a trip from one side to the other passes behind it. */
  head: Pt;
  /** Apparent shoulder width as a fraction of frame width: a relative depth/scale cue. */
  span: number;
  confidence: number;
}

export function bodyAnchors(p: PersonPose, aspect: number): BodyAnchors {
  // Work in a square space (x scaled by aspect) so offsets are equal in both directions.
  const sx = (pt: Pt) => ({ x: pt.x * aspect, y: pt.y });
  const L = sx(p.shoulderL);
  const R = sx(p.shoulderR);
  const N = sx(p.nose);
  const w = Math.max(0.02, Math.hypot(R.x - L.x, R.y - L.y));
  const back = (pt: Pt): Pt => ({ x: pt.x / aspect, y: pt.y });
  const out = 0.55 * w;
  const up = 0.45 * w;
  const head = back(N);
  return {
    left: back({ x: L.x - out, y: L.y - up }),
    right: back({ x: R.x + out, y: R.y - up }),
    head,
    span: w / aspect,
    confidence: p.confidence,
  };
}
