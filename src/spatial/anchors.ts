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
  /** Midpoint between the shoulders. */
  torso: Pt;
  /** Apparent shoulder width as a fraction of frame width: a relative depth/scale cue. */
  span: number;
  /**
   * Nose to the shoulder line, vertically, in the same units as span. It stays put when the
   * person turns sideways (the shoulders foreshorten, the neck doesn't), so the two together
   * tell turning apart from stepping back.
   */
  neck: number;
  confidence: number;
}

/** Where the hover points sit, in shoulder widths: out to the side of each shoulder, and up. */
export interface AnchorPlacement {
  out: number;
  up: number;
}
export const DEFAULT_PLACEMENT: AnchorPlacement = { out: 0.55, up: 0.45 };

export function bodyAnchors(p: PersonPose, aspect: number, place: AnchorPlacement = DEFAULT_PLACEMENT): BodyAnchors {
  // Work in a square space (x scaled by aspect) so offsets are equal in both directions.
  const sx = (pt: Pt) => ({ x: pt.x * aspect, y: pt.y });
  const L = sx(p.shoulderL);
  const R = sx(p.shoulderR);
  const N = sx(p.nose);
  const w = Math.max(0.02, Math.hypot(R.x - L.x, R.y - L.y));
  const back = (pt: Pt): Pt => ({ x: pt.x / aspect, y: pt.y });
  const out = place.out * w;
  const up = place.up * w;
  const head = back(N);
  return {
    left: back({ x: L.x - out, y: L.y - up }),
    right: back({ x: R.x + out, y: R.y - up }),
    head,
    torso: back({ x: (L.x + R.x) / 2, y: (L.y + R.y) / 2 }),
    span: w / aspect,
    neck: Math.max(0.005, (L.y + R.y) / 2 - N.y) / aspect,
    confidence: p.confidence,
  };
}

/**
 * Rough outline of a person from their pose, for when no person mask is at hand: a head
 * circle and a body from the top of the shoulders down to the bottom of the frame, wide
 * enough for arms at the sides. Does a disc (centre c, radius r, both normalized; r in frame
 * widths) touch it? A raised arm isn't in it: the person mask covers that when it is fresh.
 */
export function discTouchesBody(a: Pick<BodyAnchors, 'head' | 'torso' | 'span'>, c: Pt, r: number, aspect: number): boolean {
  const w = a.span * aspect; // shoulder width, square units
  const R = r * aspect;
  const P = { x: c.x * aspect, y: c.y };
  const H = { x: a.head.x * aspect, y: a.head.y };
  if (Math.hypot(P.x - H.x, P.y - H.y) < R + 0.5 * w) return true;
  const T = { x: a.torso.x * aspect, y: a.torso.y };
  const left = T.x - 0.65 * w; // shoulders are ±0.5 w; arms hang a little outside them
  const right = T.x + 0.65 * w;
  const top = T.y - 0.1 * w; // the top of the shoulders, just above the joints
  const dx = Math.max(left - P.x, 0, P.x - right);
  const dy = Math.max(top - P.y, 0);
  return Math.hypot(dx, dy) < R;
}
